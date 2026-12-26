# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| 0.1.x | Yes |
| < 0.1.0 | No |

## Security Model

This application runs entirely in the user's browser:

- No backend server, no image upload, and no analytics or telemetry.
- Zero runtime third-party network requests. Fonts (`Anton`, SIL OFL 1.1) and `earcut` v3.2.3 (ISC) are inlined into `index.html`.
- `esbuild` is used strictly at build time (`devDependencies`) to bundle `src/` into `index.html`.

Primary security boundaries are client-side input handling (untrusted image files), DOM/SVG injection safety, and generated binary STL, ZIP, and 3MF output integrity.

## Reporting a Vulnerability

Do not open a public GitHub issue for suspected security vulnerabilities.

Report vulnerabilities privately through GitHub Security Advisories:

https://github.com/goblinhanyikan/PNGtoSVG-Multicolor-Printing/security/advisories/new

Include:

1. A clear description of the vulnerability and affected file or export format.
2. Minimal reproduction steps or a small sample input.
3. Expected versus actual behavior and potential impact.

Reports are reviewed as soon as maintainer availability permits. Avoid public disclosure until a fix is released.
