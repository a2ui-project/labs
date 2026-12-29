// Copyright 2024 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import 'package:material_ui/material_ui.dart';
import 'package:image_picker/image_picker.dart';

import '../contracts/note_extractor.dart';
import '../fixtures/keynote_notebooks.dart';
import '../models/notebook_models.dart';

/// Payload returned by [CaptureSheet] when the user saves a note, voice memo,
/// or captured photo.
@immutable
final class CapturedNoteInput {
  const CapturedNoteInput({
    required this.kind,
    required this.rawText,
    this.imagePath,
  });

  final NoteKind kind;
  final String rawText;
  final String? imagePath;
}

/// Bottom sheet supporting typed notes, voice memos (live mic + stage scripts),
/// and photo capture (Pixel 10 camera/gallery + bundled stage-safe samples).
class CaptureSheet extends StatefulWidget {
  const CaptureSheet({
    super.key,
    required this.initialKind,
    required this.speechService,
  });

  final NoteKind initialKind;
  final SpeechCaptureService speechService;

  @override
  State<CaptureSheet> createState() => _CaptureSheetState();
}

class _CaptureSheetState extends State<CaptureSheet> {
  late NoteKind _mode;
  final TextEditingController _textController = TextEditingController();
  bool _isListening = false;

  @override
  void initState() {
    super.initState();
    _mode = widget.initialKind;
  }

  @override
  void dispose() {
    if (_isListening) {
      widget.speechService.stopListening();
    }
    _textController.dispose();
    super.dispose();
  }

  Future<void> _listenWithMic() async {
    setState(() => _isListening = true);
    try {
      final transcript = await widget.speechService.startListening();
      if (transcript != null && transcript.trim().isNotEmpty && mounted) {
        _textController.text = transcript.trim();
      }
    } on Object catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Voice capture failed: $e')));
      }
    } finally {
      if (mounted) setState(() => _isListening = false);
    }
  }

  Future<void> _pickLiveImage(ImageSource source) async {
    try {
      final picker = ImagePicker();
      final picked = await picker.pickImage(source: source, maxWidth: 1600);
      if (picked != null && mounted) {
        Navigator.of(context).pop(
          CapturedNoteInput(
            kind: NoteKind.image,
            rawText: 'Captured photo: ${picked.name}',
            imagePath: picked.path,
          ),
        );
      }
    } on Object catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Could not pick image: $e')));
      }
    }
  }

  void _submitText() {
    final text = _textController.text.trim();
    if (text.isEmpty) return;
    Navigator.of(context).pop(CapturedNoteInput(kind: _mode, rawText: text));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;

    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + bottomInset),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Add to Notebook', style: theme.textTheme.titleMedium),
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: SegmentedButton<NoteKind>(
              segments: const [
                ButtonSegment(
                  value: NoteKind.text,
                  icon: Icon(Icons.edit_note, size: 18),
                  label: Text('Text'),
                ),
                ButtonSegment(
                  value: NoteKind.voice,
                  icon: Icon(Icons.mic_none, size: 18),
                  label: Text('Voice'),
                ),
                ButtonSegment(
                  value: NoteKind.image,
                  icon: Icon(Icons.photo_camera_outlined, size: 18),
                  label: Text('Photo'),
                ),
              ],
              selected: {_mode},
              onSelectionChanged: (sel) => setState(() => _mode = sel.first),
            ),
          ),
          const SizedBox(height: 16),
          if (_mode == NoteKind.image) ...[
            Row(
              children: [
                Expanded(
                  child: FilledButton.tonalIcon(
                    onPressed: () => _pickLiveImage(ImageSource.camera),
                    icon: const Icon(Icons.photo_camera),
                    label: const Text('Camera'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _pickLiveImage(ImageSource.gallery),
                    icon: const Icon(Icons.photo_library_outlined),
                    label: const Text('Gallery'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Text(
              'Stage-Safe Sample Photos',
              style: theme.textTheme.labelMedium,
            ),
            const SizedBox(height: 6),
            for (final sample in KeynoteNotebooks.samplePhotos)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.receipt_long_outlined),
                title: Text(sample.label),
                subtitle: Text(sample.subtitle),
                trailing: const Icon(Icons.arrow_forward_ios, size: 14),
                onTap: () => Navigator.of(context).pop(
                  CapturedNoteInput(
                    kind: NoteKind.image,
                    rawText: 'Photo: ${sample.label}',
                    imagePath: sample.assetPath,
                  ),
                ),
              ),
          ] else ...[
            TextField(
              controller: _textController,
              maxLines: 3,
              decoration: InputDecoration(
                border: const OutlineInputBorder(),
                hintText: _mode == NoteKind.voice
                    ? 'Record a voice memo or tap a sample script below...'
                    : 'Type a quick note, expense, or constraint...',
              ),
            ),
            const SizedBox(height: 10),
            if (_mode == NoteKind.voice) ...[
              Row(
                children: [
                  FilledButton.tonalIcon(
                    onPressed: widget.speechService.isSupported && !_isListening
                        ? _listenWithMic
                        : null,
                    icon: Icon(_isListening ? Icons.hearing : Icons.mic),
                    label: Text(
                      _isListening
                          ? 'Listening...'
                          : (widget.speechService.isSupported
                                ? 'Record Voice'
                                : 'Mic on Pixel 10'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                'Quick Keynote Voice Scripts',
                style: theme.textTheme.labelMedium,
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final script in KeynoteNotebooks.sampleVoiceScripts)
                    ActionChip(
                      label: Text(
                        script.length > 44
                            ? '${script.substring(0, 41)}...'
                            : script,
                      ),
                      onPressed: () {
                        _textController.text = script;
                      },
                    ),
                ],
              ),
              const SizedBox(height: 10),
            ],
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(
                onPressed: _submitText,
                icon: const Icon(Icons.auto_awesome),
                label: const Text('Save & Compose'),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
