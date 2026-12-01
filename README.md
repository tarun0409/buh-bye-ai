# Signal Remover

On-device tool that removes AI provenance and other metadata (C2PA, EXIF, IPTC, XMP, generator text chunks) from photos.
See [SPEC.md](SPEC.md).

```
packages/core   Pure TypeScript engine: detect, scan, strip (zero runtime deps)
apps/web        React + Vite PWA, plus the iOS app (apps/web/ios, Capacitor)
fixtures        Test corpus (synthetic + local real samples)
```

```powershell
npm install
npm test                    # core unit tests
npm run dev                 # web app at http://localhost:5173
npm run build -w @signal-remover/web   # production PWA in apps/web/dist (static hosting, no backend)
npm run fixtures:verify     # check the fixture corpus with ExifTool
```

iOS app: built on GitHub's macOS runners and installed from Windows. See [apps/web/ios/README.md](apps/web/ios/README.md).

```powershell
npm run ios:sync -w @signal-remover/web   # native build copied into the Xcode project
```
