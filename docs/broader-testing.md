# Broader voice and routing tests

These are development observations on one Ubuntu machine. The changes under test collapse exact echoes of a small set of short voice commands and combine a blank tab request with its following destination. The installed release was kept separate from the test build.

## Synthetic English

We rendered 16 command phrases at 155 words per minute with eSpeak NG en-us+m3 and 205 with en+f3. Each voice ran once clean and once with seeded white noise. In the stress set, compound phrases also included a 450 ms pause before the first “and”. Speed, voice and pronunciation varied together. No single factor can explain the differences.

The clips included app launches, navigation, stop, dictation, web searches, typing-test navigation and first-result requests. We compared the generated action sequence with the one for the reference text, without executing the actions. The post-fix scores replay the same recognizer outputs through the updated command handling.

- 40 of 64 matched the reference transcript after punctuation and case normalization.
- The original local plan matched in 42 cases. The patched plan matched in 45, including 24 of 32 clean clips and 21 of 32 stress clips.
- Of the 19 remaining misses, 10 had no matching local route and 9 produced a different plan or different text. No action was sent to a real desktop for these comparisons.
- 15 of 24 compound requests produced the intended plan. All four “Type hello world” cases produced the wrong words. Search terms changed in several cases. No mid-sentence pause ended a clip prematurely.
- Of four silence/noise controls, one produced unrelated text. None matched a local command. An optional planner was not tested on those samples.

The estimated median from the last synthesized speech sample to final recognition was 1.30 seconds clean and 1.74 seconds under stress. The combined median was 1.59 seconds and the 95th percentile was 2.16 seconds. Estimates add the measured endpoint duration to the residual decoding wait. The harness fed audio in blocks and allowed the predicted overlap before timing the wait. These are not microphone-to-window timings. All 32 noisy samples fell back to full recognition. Noise can eliminate the latency advantage of overlap.

## Human stop commands

We drew two disjoint sets of speaker IDs from [TensorFlow Mini Speech Commands](https://www.tensorflow.org/tutorials/audio/simple_audio). Each contained 24 recordings of “stop” and four each of “go”, “no”, “up” and “down”. The test did not record a user or send speech to a remote service.

- In the development set, the old matcher accepted 8 of 24 stop clips. It often received “Stop. Stop.” The updated matcher accepted 21 of the same 24 transcripts.
- The patched pipeline accepted 23 of 24 stop clips from the separate validation speakers. One stop became “Start. Start.”
- None of the 32 control clips matched the stop rule. This small set cannot establish the false-trigger rate of continuous listening.

Keep the physical stop button or shortcut available. These recordings test a single word. They do not establish multi-step performance with human speakers.

## Execution checks

A dry run covered 660 ordered pairs across 12 installed applications, with five separators, plus 120 browser and domain combinations. All 780 produced the expected handoffs. The launch function was replaced with a recorder. The portable unit suite uses a smaller fixed application catalog.

Two isolated Xvfb and PipeWire runs injected synthetic “Open Calculator”, followed by synthetic “Stop listening” in one run and a public human “stop” clip in the other. Each produced one Calculator window and stopped recording. The session lacked an accessibility bus, so these tests do not establish named-click reliability on Wayland.

## Open questions

Prioritize real speaker recordings of dictation and multi-step commands with consent, test background conversations and different microphones, and measure actual time to a usable foreground window. Repeat on a second machine before generalizing the timings.

## Follow-up after the recognition changes

The final local pipeline uses completed Moonshine audio for a limited set of short, reversible actions. It checks endpoints against the microphone noise floor and rejects steady noise. Whisper receives more context for long clips. For searches and dictation, disagreement between local models or a low token score leaves the command editable. The 0.55 score cutoff is a heuristic. An ambiguous repeated “start” without a target pauses listening as a precaution.

On the original 64 synthetic clips, 47 transcripts matched after normalization and 50 plans matched the reference. Of those, 49 would run automatically, including 17 of 24 compound requests. Fifteen clips required review, including one correct plan. All 14 mismatches were held. This is a development set used for tuning. No live action was performed by the scoring harness. All four silence and noise samples yielded empty text.

The estimated median from speech end to recognition was 1.46 seconds overall, 1.37 seconds clean and 1.48 seconds under stress. The 17 clips handled entirely by Moonshine had a 0.64 second median. The overall 95th percentile was 2.29 seconds, slightly slower than the original 2.16 seconds. Timings come from the full run before the final wording comparison change. Replaying the affected 12 search and dictation clips after that change produced the same review decisions.

An additional 16 clips used two more synthetic voice settings at 150 and 165 words per minute. Four app and browser sequences passed automatically and 12 searches or dictations required review. The models agreed on “bluebirds” for “blue birds” in one early run. After tightening the check for low-confidence search terms, the final run held that clip. Correct text can also require review. The original four “Type hello world” samples were still misheard, and all four were held.

The 780 simulated handoffs passed again. In an isolated desktop, opening Calculator produced one window. A separate run paused on the ambiguous human stop sample, and a disputed dictation run expanded the island for review before the subsequent voice stop. These checks used a private audio server. Neither the user's microphone nor a live Wayland session was used to score the commands.

Across both human sets, 45 of 48 stop clips were transcribed as stop. One more triggered the ambiguous-stop pause, giving 46 of 48 protective stops. Two clips were missed. None of the 32 control words caused a stop. The 24-speaker validation set included 23 literal stops and one protective pause. This combines the full human run with a rerun of all 19 recordings whose captured audio changed under the quieter onset setting, plus the previously missed samples. Keep the keyboard shortcut available.

## Hands-free follow-up

On the 15 previously held synthetic clips, eight produced the intended words and action on the first attempt. Three of those used title case for “Hello World” where the reference used lowercase. The other seven still needed a spoken follow-up. Two next-tab commands worked when rephrased. Four searches worked with a spoken query correction. One compound search required a full repeat using the clean clip. These checks replayed synthetic recordings through the installed local worker and command handler. The follow-ups were selected for testing, so this is not a measured success rate on new speakers.

In separate dictation mode, both synthetic voices entered and left dictation and produced the intended words on four sentences each. Capitalization and punctuation varied. A one-shot “Type good morning” was misheard in a separate synthetic test. Long-form speech, typing into a live Wayland field, and the owner's own microphone remain unverified. A private PipeWire and Xvfb run entered and left dictation, opened Calculator once and stopped listening.

The local test suite passed 30 checks. The routing matrix passed all 780 simulated handoffs. The earlier timing figures describe earlier builds. Longer commands may require both Parakeet and Whisper and can take several seconds.

## Dictation latency

We replayed ten synthetic clips in real time through the installed local worker with previews active. They included eight dictated sentences and two “stop dictation” utterances. Median time from the last synthesized speech sample to the final transcript fell from 628 ms to 360 ms, with the same words on all ten. The measurement excludes portal approval, keyboard injection and rendering in the receiving app. Six more synthetic clips combined “start dictation” or “begin dictation” with a sentence. All six delivered the intended words to the literal typing handler.

Dictation starts provisional decoding after 120 ms of quiet and waits for 330 ms before committing a phrase. Resumed speech or an unexpected audio tail invalidates the provisional result. Longer pauses may split a sentence. Command mode retains the longer pause window for multi-step requests.
