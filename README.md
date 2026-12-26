# Webpage Saver

A Manifest V3 Chrome extension that saves the current page as a self-contained static HTML snapshot and captures accessible video frames as JPG files.

## Features

- Saves the current page as HTML with accessible stylesheets, CSS images, fonts, images, and audio embedded as data URLs.
- Removes or replaces unreadable external resources with placeholders so the saved file does not depend on broken online asset links.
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
7. Open the saved HTML file locally to view the embedded snapshot.

## Settings

Open the extension's **Options** page to choose a relative download subfolder. If **Ask where to save each file before downloading** is enabled, Chrome lets you choose each destination instead.

## Limitations

- The HTML is a static snapshot; scripts are removed.
- Assets that cannot be fetched are replaced with placeholders.
- Embedded frames, plugins, and unreadable media are represented by placeholders.
- Cross-origin, protected, or otherwise unreadable video frames cannot be captured because the canvas becomes tainted or no frame is available.
- Windows 7 support requires Chrome 109 or earlier, the last Chrome version that supports Windows 7.
