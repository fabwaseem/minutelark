// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Reads the sample meeting aloud with the voices built into Windows, so the
//! sample has real audio without shipping or downloading any.
use std::sync::{Mutex, PoisonError};

use windows::Media::SpeechSynthesis::{SpeechSynthesizer, VoiceGender};
use windows::Storage::Streams::DataReader;
use windows::core::{HSTRING, Result};

pub struct Spoken {
    pub rate: u32,
    pub samples: Vec<f32>,
}

/// Windows can end the whole process when two threads make speech at once.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// `second` picks a different voice from the first where one is installed.
pub fn speak(text: &str, second: bool) -> Result<Spoken> {
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner);
    let synth = SpeechSynthesizer::new()?;
    let want = if second { VoiceGender::Female } else { VoiceGender::Male };
    let english: Vec<_> = SpeechSynthesizer::AllVoices()?
        .into_iter()
        .filter(|v| v.Language().is_ok_and(|l| l.to_string().starts_with("en")))
        .collect();
    let voice = english
        .iter()
        .find(|v| v.Gender().is_ok_and(|g| g == want))
        .or(english.first());
    if let Some(v) = voice {
        synth.SetVoice(v)?;
    }
    let stream = synth.SynthesizeTextToStreamAsync(&HSTRING::from(text))?.join()?;
    let size = stream.Size()? as u32;
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    reader.LoadAsync(size)?.join()?;
    let mut bytes = vec![0u8; size as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(parse(&bytes))
}

fn parse(b: &[u8]) -> Spoken {
    let u32_at = |i: usize| b.get(i..i + 4).and_then(|x| x.try_into().ok()).map_or(0, u32::from_le_bytes);
    let mut rate = 16_000;
    let mut at = 12;
    while at + 8 <= b.len() {
        let len = u32_at(at + 4) as usize;
        match &b[at..at + 4] {
            b"fmt " => rate = u32_at(at + 12),
            b"data" => {
                let end = (at + 8 + len).min(b.len());
                let samples = b[at + 8..end]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|x| f32::from(i16::from_le_bytes(*x)) / 32768.0)
                    .collect();
                return Spoken { rate, samples };
            }
            _ => {}
        }
        at += 8 + len + (len & 1);
    }
    Spoken { rate, samples: vec![] }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// This used to end the process now and then. A PC without voices gives an error instead.
    #[test]
    fn speaking_from_several_threads_is_safe() {
        std::thread::scope(|s| {
            for t in 0..4 {
                s.spawn(move || (0..15).for_each(|_| drop(speak("Good morning.", t % 2 == 0))));
            }
        });
    }
}
