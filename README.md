# Enhanced Fortnite.gg

Tampermonkey userscript with locker tracking and Epic locker import on Fortnite.gg, plus free-item shop controls for Fortnite.com.

## Install

1. Install Tampermonkey in your browser.
2. Open [`EnhancedFNGG.user.js`](https://github.com/Scworch/EnhancedFNGG/raw/refs/heads/main/EnhancedFNGG.user.js).
3. Confirm the installation in Tampermonkey.

Allow the requested Tampermonkey grants and host access; the locker importer needs these to authenticate with Epic and load cosmetic metadata. The script declares GitHub `@updateURL` and `@downloadURL` metadata for automatic updates.

## Import behavior

Locker imports retain items already present on Fortnite.gg, re-sort them when Epic profile data is available, and include mapped built-in emotes. Items with Epic acquisition timestamps are ordered newest first. Items without timestamps use Fortnite's chronological season ID when available, including OG, Remix, and mini-seasons; otherwise they follow reverse Epic profile order. Equal sort keys resolve deterministically, and anchored rewards stay beside their carrier without overriding distinct acquisition dates. All IDs are written in one ordered API request rather than split across a URL import and a continuation request. Completed bundles are positioned by their acquisition timestamp when available, or anchored near their components when it is not. Pet quest rewards are anchored beside their pet carrier and ordered by release season.

Import confirmation saves the complete intended ID order and opens the clean locker page. There, the script checks that the locker has not gained unrelated items, replaces its contents in one ordered locker-add request, and verifies the server's saved order before refreshing. This avoids URL-length-based splitting and prevents separate import parts from being reordered.

On desktop locker pages, the left-side backup tab can save named snapshots of the current ordered locker. Snapshots are stored locally in Tampermonkey storage and isolated by locker ID. Each entry shows its saved date and item count; it can be renamed, deleted, or restored. Saving reads the current locker from Fortnite.gg, and restore asks for confirmation, replaces its contents in one ordered request, then verifies the exact item list and order before refreshing the page.

Shop prices are read from the current, non-struck price text. Existing implausible prices are excluded from totals; the importer repairs them only when it can safely separate a concatenated current price from the listed original price, or when the offer's current price is visible again.

## Locker Importer attribution

The Fortnite.gg locker importer in `EnhancedFNGG.user.js` is based on Fortnite.gg Locker Importer 4.1.1 by ItsReepze. Attribution is retained in the userscript metadata and this README. Its upstream source is available at [ItsReepze/fngg-locker-importer](https://github.com/ItsReepze/fngg-locker-importer).

The importer is distributed under the MIT License:

> MIT License
>
> Copyright (c) 2026 ItsReepze
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
