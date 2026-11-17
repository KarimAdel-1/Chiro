# Writes the spike's synthetic audio with the Windows speech voices (free, local, no account):
#   fixtures/candidate.wav     candidate lines only (Zira), 2.5 s of silence after each
#   fixtures/interviewer.wav   interviewer lines only (David)
#   fixtures/room.wav          both voices alternating, as one microphone would hear an in-person room
# All files: 24 kHz, 16-bit, mono PCM (the realtime transcription input format).
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Get-Content (Join-Path $here "fixtures/script.json") -Raw | ConvertFrom-Json
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$voices = @{ interviewer = "Microsoft David Desktop"; candidate = "Microsoft Zira Desktop" }

function Write-Wav($path, $turns) {
  $pb = New-Object System.Speech.Synthesis.PromptBuilder
  $pb.AppendBreak([TimeSpan]::FromMilliseconds(1000))
  foreach ($t in $turns) {
    $pb.StartVoice($voices[$t.speaker])
    $pb.AppendText($t.text)
    $pb.EndVoice()
    $pb.AppendBreak([TimeSpan]::FromMilliseconds(2500))
  }
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.Rate = 0
  $s.SetOutputToWaveFile($path, $fmt)
  $s.Speak($pb)
  $s.Dispose()
  Write-Output "wrote $path"
}

Write-Wav (Join-Path $here "fixtures/candidate.wav") ($script.turns | Where-Object { $_.speaker -eq "candidate" })
Write-Wav (Join-Path $here "fixtures/interviewer.wav") ($script.turns | Where-Object { $_.speaker -eq "interviewer" })
Write-Wav (Join-Path $here "fixtures/room.wav") $script.turns
