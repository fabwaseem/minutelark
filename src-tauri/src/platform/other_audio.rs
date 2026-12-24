// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! The microphone on macOS and Linux, through cpal. The sound the computer plays
//! cannot be recorded here yet.
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, Sample, SampleFormat, SizedSample, StreamConfig};

use super::{Input, InputDevice};
use crate::core::audio::source::{Capture, Clock, Packet, Source};
use crate::error::{AppError, Result};

/// Nanoseconds since the first use. Never runs backwards.
pub fn clock() -> Clock {
    static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    let start = *START.get_or_init(Instant::now);
    Arc::new(move || start.elapsed().as_nanos() as i64)
}

fn explain(e: &cpal::Error) -> AppError {
    tracing::warn!(kind = ?e.kind(), error = %e, "microphone");
    match e.kind() {
        ErrorKind::PermissionDenied => AppError::new(
            "mic_blocked",
            "Minutelark is not allowed to use the microphone.",
            if cfg!(target_os = "macos") {
                "Open System Settings, Privacy & Security, Microphone, and allow Minutelark."
            } else {
                "Allow microphone access for this program in your system's settings."
            },
        ),
        ErrorKind::DeviceBusy => AppError::new("device_busy", "Another program is using the microphone.", "Close that program and try again."),
        _ => AppError::new("device", "The connection to the microphone was lost.", "Minutelark keeps trying to reconnect."),
    }
}

fn no_device() -> AppError {
    AppError::new("no_device", "There is no microphone.", "Connect one, or choose it in your system's sound settings.")
}

/// Lists microphones by name. Does not open or listen to any of them.
pub fn microphones() -> Result<Vec<InputDevice>> {
    let host = cpal::default_host();
    let default = host.default_input_device().and_then(|d| d.id().ok());
    Ok(host
        .input_devices()
        .map_err(|e| explain(&e))?
        .filter_map(|d| {
            let id = d.id().ok()?;
            let name = d.description().ok()?.name().to_owned();
            Some(InputDevice { name, default: default.as_ref() == Some(&id), id: id.to_string() })
        })
        .collect())
}

struct Microphone {
    id: Option<String>,
    clock: Clock,
}

/// Only the microphone can be opened here. See `SYSTEM_SOUND`.
pub fn source(input: Input, clock: Clock) -> Result<Box<dyn Source>> {
    match input {
        Input::Microphone(id) => Ok(Box::new(Microphone { id, clock })),
        _ => Err(AppError::new(
            "no_system_sound",
            "Minutelark can only record the sound of this computer on Windows.",
            "Record your microphone, or import a recording made by your meeting app.",
        )),
    }
}

struct MicrophoneCapture {
    /// Dropping it closes the microphone.
    _stream: cpal::Stream,
    packets: Receiver<Result<Packet>>,
}

fn listen<T>(device: &cpal::Device, config: StreamConfig, clock: Clock, tx: Sender<Result<Packet>>) -> std::result::Result<cpal::Stream, cpal::Error>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let (channels, rate) = (usize::from(config.channels).max(1), config.sample_rate);
    let failed = tx.clone();
    device.build_input_stream(
        config,
        move |data: &[T], _: &cpal::InputCallbackInfo| {
            let frames: Vec<f32> = data
                .chunks_exact(channels)
                .map(|f| f.iter().map(|s| f32::from_sample(*s)).sum::<f32>() / channels as f32)
                .collect();
            let length = frames.len() as i64 * 1_000_000_000 / i64::from(rate.max(1));
            let _ = tx.send(Ok(Packet { at_ns: clock() - length, rate, frames }));
        },
        move |e: cpal::Error| {
            // The stream goes on after these.
            if !matches!(e.kind(), ErrorKind::Xrun | ErrorKind::RealtimeDenied | ErrorKind::DeviceChanged) {
                let _ = failed.send(Err(explain(&e)));
            }
        },
        None,
    )
}

impl Source for Microphone {
    fn open(&mut self) -> Result<Box<dyn Capture>> {
        let host = cpal::default_host();
        let device = match &self.id {
            Some(id) => id.parse().ok().and_then(|id| host.device_by_id(&id)),
            None => host.default_input_device(),
        }
        .ok_or_else(no_device)?;
        let found = device.default_input_config().map_err(|e| explain(&e))?;
        let format = found.sample_format();
        let config: StreamConfig = found.into();
        let (tx, packets) = channel();
        let clock = self.clock.clone();
        let stream = match format {
            SampleFormat::I8 => listen::<i8>(&device, config, clock, tx),
            SampleFormat::I16 => listen::<i16>(&device, config, clock, tx),
            SampleFormat::I24 => listen::<cpal::I24>(&device, config, clock, tx),
            SampleFormat::I32 => listen::<i32>(&device, config, clock, tx),
            SampleFormat::U8 => listen::<u8>(&device, config, clock, tx),
            SampleFormat::U16 => listen::<u16>(&device, config, clock, tx),
            SampleFormat::F32 => listen::<f32>(&device, config, clock, tx),
            SampleFormat::F64 => listen::<f64>(&device, config, clock, tx),
            f => {
                tracing::warn!(format = %f, "microphone format");
                return Err(AppError::new("device", "This microphone uses a sound format Minutelark does not know.", "Choose another microphone."));
            }
        }
        .map_err(|e| explain(&e))?;
        stream.play().map_err(|e| explain(&e))?;
        Ok(Box::new(MicrophoneCapture { _stream: stream, packets }))
    }
}

impl Capture for MicrophoneCapture {
    fn read(&mut self, timeout: Duration) -> Result<Option<Packet>> {
        match self.packets.recv_timeout(timeout) {
            Ok(p) => p.map(Some),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(RecvTimeoutError::Disconnected) => {
                Err(AppError::new("device", "The connection to the microphone was lost.", "Minutelark keeps trying to reconnect."))
            }
        }
    }
}
