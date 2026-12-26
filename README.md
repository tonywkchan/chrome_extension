# Webpage Saver

A Manifest V3 Chrome extension that saves the current page as a static HTML snapshot and captures accessible video frames as JPG files.

## Features

- Saves the current page as HTML.
- Inlines accessible stylesheets and images into the HTML snapshot.
- Captures the first available frame of each video and downloads it as a JPG.
- Replaces captured videos with their JPG frames in the HTML snapshot.
- Configures a subfolder under Chrome's default download directory, or asks where to save each file.

## Installation

1. Download or clone this repository.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select this repository folder.
5. Open a webpage and click the **Webpage Saver** extension icon.
6. Click **Save HTML + video frames**.

## Settings

Open the extension's **Options** page to choose a relative download subfolder. If **Ask where to save each file before downloading** is enabled, Chrome lets you choose each destination instead.

## Limitations

- The HTML is a static snapshot; scripts are removed.
- Cross-origin assets that cannot be fetched are left as original URLs.
- Cross-origin, protected, or otherwise unreadable video frames cannot be captured because the canvas becomes tainted or no frame is available.
- Windows 7 support requires Chrome 109 or earlier, the last Chrome version that supports Windows 7.
