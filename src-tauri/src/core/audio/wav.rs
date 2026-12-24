// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Append-only 16-bit mono WAV files that survive a crash.
//!
//! Samples are written as they arrive. The header sizes are refreshed and the
//! file is flushed to disk every couple of seconds, so a crash loses at most the
//! last moments, and `recover` repairs the header from the real file length.
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use super::RATE;

pub const HEADER_LEN: u64 = 44;
const SYNC_EVERY_SAMPLES: u64 = RATE as u64 * 2;

fn header(data_len: u64) -> [u8; HEADER_LEN as usize] {
    let data = u32::try_from(data_len).unwrap_or(u32::MAX - 36);
    let mut h = [0u8; HEADER_LEN as usize];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&data.saturating_add(36).to_le_bytes());
    h[8..16].copy_from_slice(b"WAVEfmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&1u16.to_le_bytes());
    h[24..28].copy_from_slice(&RATE.to_le_bytes());
    h[28..32].copy_from_slice(&(RATE * 2).to_le_bytes());
    h[32..34].copy_from_slice(&2u16.to_le_bytes());
    h[34..36].copy_from_slice(&16u16.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&data.to_le_bytes());
    h
}

pub struct WavWriter {
    file: File,
    path: PathBuf,
    samples: u64,
    synced: u64,
    buf: Vec<u8>,
}

impl WavWriter {
    pub fn create(path: &Path) -> io::Result<Self> {
        let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
        file.write_all(&header(0))?;
        file.sync_data()?;
        Ok(Self {
            file,
            path: path.to_path_buf(),
            samples: 0,
            synced: 0,
            buf: Vec::new(),
        })
    }

    pub fn samples(&self) -> u64 {
        self.samples
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn write(&mut self, samples: &[i16]) -> io::Result<()> {
        self.buf.clear();
        self.buf.reserve(samples.len() * 2);
        for s in samples {
            self.buf.extend_from_slice(&s.to_le_bytes());
        }
        self.file.write_all(&self.buf)?;
        self.samples += samples.len() as u64;
        if self.samples - self.synced >= SYNC_EVERY_SAMPLES {
            self.sync()?;
        }
        Ok(())
    }

    pub fn sync(&mut self) -> io::Result<()> {
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(&header(self.samples * 2))?;
        self.file.seek(SeekFrom::End(0))?;
        self.file.sync_data()?;
        self.synced = self.samples;
        Ok(())
    }

    pub fn finish(mut self) -> io::Result<u64> {
        self.sync()?;
        Ok(self.samples)
    }
}

/// Repairs the header after a crash. Returns the number of samples kept.
pub fn recover(path: &Path) -> io::Result<u64> {
    let mut file = OpenOptions::new().read(true).write(true).open(path)?;
    let len = file.metadata()?.len();
    let data = len.saturating_sub(HEADER_LEN) & !1;
    file.set_len(HEADER_LEN + data)?;
    file.seek(SeekFrom::Start(0))?;
    file.write_all(&header(data))?;
    file.sync_all()?;
    Ok(data / 2)
}

/// Reads samples from one of our own files.
pub struct WavReader {
    file: File,
    samples: u64,
}

impl WavReader {
    pub fn open(path: &Path) -> io::Result<Self> {
        let mut file = File::open(path)?;
        let mut h = [0u8; HEADER_LEN as usize];
        file.read_exact(&mut h)?;
        if &h[0..4] != b"RIFF" || h[24..28] != RATE.to_le_bytes() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "not a Minutelark audio file",
            ));
        }
        let samples = (file.metadata()?.len() - HEADER_LEN) / 2;
        Ok(Self { file, samples })
    }

    pub fn len(&self) -> u64 {
        self.samples
    }

    pub fn is_empty(&self) -> bool {
        self.samples == 0
    }

    pub fn read_at(&mut self, start: u64, count: usize) -> io::Result<Vec<i16>> {
        let start = start.min(self.samples);
        let count = (count as u64).min(self.samples - start) as usize;
        self.file.seek(SeekFrom::Start(HEADER_LEN + start * 2))?;
        let mut bytes = vec![0u8; count * 2];
        self.file.read_exact(&mut bytes)?;
        Ok(bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b))
            .collect())
    }
}

pub fn to_i16(x: f32) -> i16 {
    (x.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

pub fn to_f32(x: i16) -> f32 {
    f32::from(x) / 32768.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_and_reads_back() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        let mut w = WavWriter::create(&p).unwrap();
        let data: Vec<i16> = (0..50_000).map(|i| (i % 3000) as i16).collect();
        w.write(&data).unwrap();
        assert_eq!(w.finish().unwrap(), 50_000);
        let mut r = WavReader::open(&p).unwrap();
        assert_eq!(r.len(), 50_000);
        assert_eq!(r.read_at(100, 10).unwrap(), data[100..110]);
        assert_eq!(r.read_at(49_995, 100).unwrap().len(), 5);
    }

    #[test]
    fn never_overwrites_an_existing_recording() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        std::fs::write(&p, b"keep").unwrap();
        assert!(WavWriter::create(&p).is_err());
        assert_eq!(std::fs::read(&p).unwrap(), b"keep");
    }

    #[test]
    fn recovers_stale_header_and_half_sample() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        let mut w = WavWriter::create(&p).unwrap();
        w.write(&vec![7i16; 1000]).unwrap(); // below the sync threshold
        drop(w);
        let mut f = OpenOptions::new().append(true).open(&p).unwrap();
        f.write_all(&[1]).unwrap(); // torn write
        drop(f);
        assert_eq!(recover(&p).unwrap(), 1000);
        let bytes = std::fs::read(&p).unwrap();
        assert_eq!(bytes.len(), 44 + 2000);
        assert_eq!(bytes[40..44], 2000u32.to_le_bytes());
    }

    #[test]
    fn recovers_a_header_lost_to_power_failure() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        std::fs::write(&p, vec![0u8; 44 + 320]).unwrap();
        assert_eq!(recover(&p).unwrap(), 160);
        assert_eq!(WavReader::open(&p).unwrap().len(), 160);
        std::fs::write(&p, b"RI").unwrap();
        assert_eq!(recover(&p).unwrap(), 0);
    }
}
