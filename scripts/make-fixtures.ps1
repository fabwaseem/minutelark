# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
# Generates a two-track synthetic meeting with exact word times, using the voices
# that ship with Windows. No microphone or system audio is involved.
param([string]$Out = "$PSScriptRoot/../.fixtures/meeting")
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$lines = @(
  @(1, "Good morning. Thanks for making time today. I wanted to go through the Hartwell proposal before Friday."),
  @(0, "Morning. Yes, I read the draft last night. The scope looks right, but the timeline worries me."),
  @(1, "What part of the timeline?"),
  @(0, "The data migration. We gave it two weeks, and the last one took five."),
  @(1, "That is fair. Let us plan five weeks for the migration and move the launch to the ninth of March."),
  @(0, "Agreed. I will update the plan and send it to Priya by Thursday."),
  @(1, "Great. On budget, they asked for a fixed price. I would rather quote forty two thousand dollars with a cap on changes."),
  @(0, "I am comfortable with that, as long as the change limit is written into the contract."),
  @(1, "Then we have a decision. Fixed price, forty two thousand, with a written limit on changes."),
  @(0, "Can you check whether their legal team needs the new privacy terms?"),
  @(1, "Yes. I will ask Daniel tomorrow and copy you in."),
  @(0, "Perfect. Anything else?"),
  @(1, "No, that covers it. Talk to you on Thursday.")
)
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$voices = @("Microsoft David Desktop", "Microsoft Zira Desktop")
# SpeakProgress counts in samples of the voice itself (16 kHz), not of the output.
$native = 16000
$rate = 48000; $at = [int]($rate * 1.0)
$parts = @(); $words = New-Object System.Collections.ArrayList
foreach ($l in $lines) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice($voices[$l[0]])
  $ms = New-Object System.IO.MemoryStream
  $s.SetOutputToAudioStream($ms, $fmt)
  $id = "w" + [guid]::NewGuid().ToString("N")
  Register-ObjectEvent $s SpeakProgress -SourceIdentifier $id | Out-Null
  $s.Speak($l[1]); $s.SetOutputToNull()
  foreach ($e in Get-Event -SourceIdentifier $id -ErrorAction SilentlyContinue) {
    $a = $e.SourceEventArgs
    [void]$words.Add(@{ track = $l[0]; text = $a.Text; ms = [int]($at * 1000 / $rate + $a.AudioPosition.TotalMilliseconds * $native / $rate) })
    Remove-Event -EventIdentifier $e.EventIdentifier
  }
  Unregister-Event $id
  $pcm = $ms.ToArray(); $parts += , @($l[0], $at, $pcm)
  $at += [int]($pcm.Length / 2) + [int]($rate * 0.45); $s.Dispose()
}
$total = ($at + $rate) * 2
foreach ($t in 0, 1) {
  $buf = New-Object byte[] $total
  foreach ($p in $parts) { if ($p[0] -eq $t) { [Array]::Copy($p[2], 0, $buf, $p[1] * 2, $p[2].Length) } }
  $f = [IO.File]::Create("$Out/$(@('you','others')[$t]).wav"); $w = New-Object IO.BinaryWriter($f)
  $w.Write([Text.Encoding]::ASCII.GetBytes("RIFF")); $w.Write([int]($total + 36)); $w.Write([Text.Encoding]::ASCII.GetBytes("WAVEfmt "))
  $w.Write([int]16); $w.Write([int16]1); $w.Write([int16]1); $w.Write([int]$rate); $w.Write([int]($rate * 2)); $w.Write([int16]2); $w.Write([int16]16)
  $w.Write([Text.Encoding]::ASCII.GetBytes("data")); $w.Write([int]$total); $w.Write($buf); $w.Close()
}
ConvertTo-Json @{ words = $words; lines = @($lines | % { @{ track = $_[0]; text = $_[1] } }) } -Depth 4 | Set-Content "$Out/truth.json" -Encoding utf8
"$([math]::Round($at / $rate, 1)) s, $($words.Count) words"
