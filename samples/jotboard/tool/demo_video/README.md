# JotBoard demo video tool

`make_demo_video.py` regenerates the narrated JotBoard demo video. You edit two
JSON files and run one command:

- [`narration.json`](narration.json) holds the voiceover lines and the voice
  settings.
- [`storyboard.json`](storyboard.json) holds the taps and swipes on the phone,
  and names the line that plays over each one.

The video is paced to the audio. Each storyboard step runs its UI events, then
waits for its narration clip to finish before the next step starts.

## Requirements

- Python 3.11 or later. The tool only uses the standard library.
- `adb`, `ffmpeg`, and `ffprobe` on `PATH`.
- A `GEMINI_API_KEY` environment variable, for the speech model and for the
  transcription that checks each clip.
- A Pixel 10 with the JotBoard debug build installed, connected over `adb`, and
  in Airplane Mode. The storyboard refuses to record with Airplane Mode off
  because the narration says the phone is offline.

The swipe coordinates in `storyboard.json` are for a 1080 x 2424 screen. Taps
find their target by its on-screen label, so they don't depend on the screen
size.

## Usage

Run from `samples/jotboard/`:

```bash
python3 tool/demo_video/make_demo_video.py
```

That runs four stages in order and writes `build/demo_video/jotboard_demo.mp4`.
You can also run stages one at a time:

```bash
python3 tool/demo_video/make_demo_video.py voice
python3 tool/demo_video/make_demo_video.py record
python3 tool/demo_video/make_demo_video.py merge verify
```

1. `voice` turns each line into a WAV clip. It transcribes every clip and keeps
   it only if the words match the line, so a clip that misreads its line is
   generated again. Clips are cached in `build/demo_video/clips/`, and only
   lines you changed are generated again.
2. `record` resets the app's sample data, drives the storyboard on the phone,
   and records the screen to `raw.mp4`. It turns on Do Not Disturb while
   recording and restores your setting afterwards.
3. `merge` trims the recording and lays each clip over the moment its UI event
   happened.
4. `verify` writes `cues_1.png`, `cues_2.png`, and so on, with one frame per
   line taken near the end of that line. Look at them to confirm that each
   frame shows what its line describes. It also transcribes the final audio
   and fails if it doesn't match the narration.

Use `--out` to change the working folder and `--video` to change where the
final video is written.

## Changing the narration

Edit the `text` of a clip in `narration.json`, then run the tool again. A
changed line gets a new clip, and because the pacing follows the clip lengths,
the phone has to be recorded again too.

To add a line, add a clip to `narration.json` and a step that says it to
`storyboard.json`. The tool stops with an error if a clip has no step or a
step names a clip that doesn't exist.

Some speech models read a style instruction aloud instead of following it. Set
`style_prompt` only for a model that follows it. The transcript check rejects
clips that include the instruction.

## Changing the UI events

Each step in `storyboard.json` has these fields:

| Field          | Meaning                                                        |
| -------------- | -------------------------------------------------------------- |
| `say`          | The id of the narration clip for this step. Required.          |
| `before`       | Actions to run before the line starts.                         |
| `during`       | Actions to run while the line plays, each with an `at` offset. |
| `after`        | Actions to run once the line and its pause are over.           |
| `wait_for`     | A label that must appear on screen before the step can end.    |
| `wait_timeout` | How long to wait for that label, in seconds. Defaults to 25.   |
| `min_hold`     | The shortest time this step stays on screen, in seconds.       |

An action is one of these:

```json
{ "tap": "Notes", "class": "Button" }
{ "tap": [540, 1200] }
{ "swipe": [540, 1700, 540, 950], "ms": 350 }
{ "wait": 0.5 }
{ "key": 4 }
```

A `tap` with a label taps the first on-screen element whose accessibility
label contains that text. Add `class` to narrow the match, for example to tell
the `Notes` tab from a heading that also contains "Notes".

The `timing` block sets the pauses for every step: `lead` is the delay between
a UI event and the start of its line, `gap` is the pause after a line, and
`min_hold` is the shortest time any screen stays up.

The `sync_marker` is a tap that changes the whole screen, and a second tap
that undoes it. The tool performs both before the story starts and uses the
first one to line up the audio. Both are trimmed from the final video.

The screen recorder stops after 180 seconds. The tool reports an error before
recording if the narration and pauses add up to more than that.

## Tests

```bash
cd tool/demo_video
uv run --with pytest pytest
```

The tests don't need a phone, `ffmpeg`, or network access. The record stage is
tested against a fake device and a fake clock.
