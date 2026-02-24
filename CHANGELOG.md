# Change Log

All notable changes to the "copilot-image-reader" extension will be documented in this file.

## [0.1.0] - 2026-02-24

### Added
- Smart model fallback: automatically tries multiple models when the first one fails
- Model memory: remembers the last successful vision model for faster responses
- Prioritized model selection order (GPT-4o → user's selected model → other vision-capable models)
- Support for multiple image formats: PNG, JPEG, GIF, WebP, BMP
- Clean error messages when vision is not available

### Changed
- Improved model selection logic to prioritize GPT-4o (most reliable vision model)
- Removed debug logging for cleaner output
- Streamlined image processing pipeline

### Fixed
- Fixed image attachment detection for non-Uri image objects
- Fixed fallback model switching when primary model doesn't support vision

## [0.0.1] - 2026-02-03

### Added
- Initial release
- Basic image analysis via `@image` chat participant
- GitHub Copilot Language Model API integration