// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Turns an audio or video file into one of our 16 kHz mono files.
use std::fs::File;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use opus_decoder::OpusDecoder;
use symphonia::core::codecs::audio::well_known::CODEC_ID_OPUS;
use symphonia::core::codecs::audio::{AudioCodecParameters, AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

use super::RATE;
use super::resample::Resampler;
use super::wav::{WavWriter, to_i16};
use crate::error::{AppError, Result};

pub const EXTENSIONS: &[&str] = &[
    "wav", "mp3", "m4a", "aac", "flac", "ogg", "oga", "mp4", "m4v", "mov", "mkv", "webm", "caf",
    "aif", "aiff", "opus",
    // Read with the decoders in Windows.
    #[cfg(windows)]
    "wma",
    #[cfg(windows)]
    "wmv",
];

fn unreadable(detail: &str) -> AppError {
    AppError::new(
        "unsupported_audio",
        format!("Minutelark could not read the audio in this file ({detail})."),
        "Convert it to MP3, M4A or WAV and import that instead.",
    )
}

pub fn silent() -> AppError {
    AppError::new(
        "no_sound",
        "This file has no sound in it.",
        "Check that it is the right file. Some screen recorders save the audio separately.",
    )
}

/// Writes mono samples at any rate to a new file. Shared by every decoder.
pub struct Sink<'a> {
    wav: WavWriter,
    resampler: Option<(u32, Resampler)>,
    mono: Vec<f32>,
    out: Vec<f32>,
    pcm: Vec<i16>,
    cancel: &'a AtomicBool,
}

impl<'a> Sink<'a> {
    pub fn new(dst: &Path, cancel: &'a AtomicBool) -> Result<Self> {
        Ok(Self {
            wav: WavWriter::create(dst)?,
            resampler: None,
            mono: Vec::new(),
            out: Vec::new(),
            pcm: Vec::new(),
            cancel,
        })
    }

    pub fn push(&mut self, interleaved: &[f32], channels: usize, rate: u32) -> Result<()> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err(AppError::cancelled());
        }
        if channels == 0 || rate == 0 {
            return Err(unreadable("it has no channels"));
        }
        self.mono.clear();
        self.mono.extend(
            interleaved
                .chunks_exact(channels)
                .map(|f| f.iter().sum::<f32>() / channels as f32),
        );
        if self.resampler.as_ref().is_none_or(|(r, _)| *r != rate) {
            self.drain()?;
            self.resampler = Some((rate, Resampler::new(rate, RATE)));
        }
        if let Some((_, r)) = &mut self.resampler {
            r.push(&self.mono, 0.0, &mut self.out);
        }
        self.write()
    }

    pub fn seconds(&self) -> f64 {
        self.wav.samples() as f64 / f64::from(RATE)
    }

    fn drain(&mut self) -> Result<()> {
        if let Some((_, r)) = &mut self.resampler {
            r.flush(&mut self.out);
        }
        self.write()
    }

    fn write(&mut self) -> Result<()> {
        self.pcm.clear();
        self.pcm.extend(self.out.iter().map(|&x| to_i16(x)));
        self.out.clear();
        self.wav.write(&self.pcm)?;
        Ok(())
    }

    pub fn finish(mut self) -> Result<u64> {
        self.drain()?;
        let n = self.wav.finish()?;
        if n == 0 {
            return Err(silent());
        }
        Ok(n)
    }
}

/// Opus is what phones and chat apps use for voice messages. The reader knows
/// the container but has no decoder for it.
struct Opus {
    decoder: OpusDecoder,
    channels: usize,
    pcm: Vec<f32>,
}

const OPUS_RATE: u32 = 48_000;

impl Opus {
    fn new(p: &AudioCodecParameters) -> Result<Self> {
        let channels = p.channels.as_ref().map_or(2, |c| c.count());
        let decoder = OpusDecoder::new(OPUS_RATE, channels).map_err(|e| unreadable(&e.to_string()))?;
        let pcm = vec![0.0; decoder.max_frame_size_per_channel() * channels];
        Ok(Self { decoder, channels, pcm })
    }

    /// The sound in one packet, or None if the packet is damaged.
    fn decode(&mut self, data: &[u8], trim_start: u64, trim_end: u64) -> Option<&[f32]> {
        let n = self.decoder.decode_float(data, &mut self.pcm, false).ok()?;
        let end = n.saturating_sub(trim_end as usize);
        let start = (trim_start as usize).min(end);
        self.pcm.get(start * self.channels..end * self.channels)
    }
}

enum Decoder {
    Opus(Box<Opus>),
    Other(Box<dyn AudioDecoder>),
}

pub fn decode(
    src: &Path,
    dst: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f32),
) -> Result<u64> {
    let file = File::open(src)?;
    let mut hint = Hint::new();
    if let Some(ext) = src.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            MediaSourceStream::new(Box::new(file), Default::default()),
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|e| unreadable(&e.to_string()))?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| unreadable("it has no audio track"))?;
    let id = track.id;
    let total = track
        .num_frames
        .zip(track.time_base)
        .map(|(n, tb)| n as f64 * f64::from(tb.numer.get()) / f64::from(tb.denom.get()));
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| unreadable("unknown audio format"))?;
    let mut decoder = if params.codec == CODEC_ID_OPUS {
        Decoder::Opus(Box::new(Opus::new(params)?))
    } else {
        let d = symphonia::default::get_codecs()
            .make_audio_decoder(params, &AudioDecoderOptions::default())
            .map_err(|e| unreadable(&e.to_string()))?;
        Decoder::Other(d)
    };

    let mut sink = Sink::new(dst, cancel)?;
    let mut samples: Vec<f32> = Vec::new();
    let mut bad = 0u32;
    loop {
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => break,
            // A cut-off download still gives everything up to the break.
            Err(SymError::IoError(_)) => break,
            Err(e) => {
                tracing::warn!(error = %e, "import stopped early");
                break;
            }
        };
        if packet.track_id != id {
            continue;
        }
        let sound = match &mut decoder {
            Decoder::Opus(o) => {
                let channels = o.channels;
                o.decode(&packet.data, packet.trim_start.get(), packet.trim_end.get()).map(|pcm| (pcm, channels, OPUS_RATE))
            }
            Decoder::Other(d) => match d.decode(&packet) {
                Ok(buf) => {
                    let (ch, rate) = (buf.spec().channels().count(), buf.spec().rate());
                    samples.resize(buf.samples_interleaved(), 0.0);
                    buf.copy_to_slice_interleaved(&mut samples);
                    Some((samples.as_slice(), ch, rate))
                }
                Err(SymError::DecodeError(_)) => None,
                Err(e) => return Err(unreadable(&e.to_string())),
            },
        };
        let Some((pcm, channels, rate)) = sound else {
            bad += 1;
            if bad > 1000 {
                return Err(unreadable("too much of it is damaged"));
            }
            continue;
        };
        sink.push(pcm, channels, rate)?;
        if let Some(t) = total.filter(|t| *t > 0.0) {
            progress((sink.seconds() / t).min(1.0) as f32);
        }
    }
    sink.finish()
}

/// Decodes with the built-in decoders, then with the ones in Windows.
pub fn import(src: &Path, dst: &Path, cancel: &AtomicBool, progress: impl FnMut(f32)) -> Result<u64> {
    // Decoders meet files from anywhere. A fault in one must end as a message.
    let decoded = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| decode(src, dst, cancel, progress)))
        .unwrap_or_else(|_| Err(unreadable("its decoder stopped")));
    let _first = match decoded {
        Ok(n) => return Ok(n),
        Err(e) if e.code != "unsupported_audio" => return Err(e),
        Err(e) => e,
    };
    #[cfg(windows)]
    {
        if dst.exists() {
            std::fs::remove_file(dst)?;
        }
        let mut sink = Sink::new(dst, cancel)?;
        crate::platform::windows_media::decode(src, &mut sink)?;
        return sink.finish();
    }
    #[allow(unreachable_code)]
    Err(_first)
}
