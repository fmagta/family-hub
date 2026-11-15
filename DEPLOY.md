# Deploy targets

Each target has its own clasp project file at the repo root, so a push can only reach the script that file names. `clasp -u <name>` chooses which Google login to use, not which script. (clasp 3 refuses a `rootDir` outside the folder that holds the project file, so the files sit next to `dist/`.)

| Project file | What it is | Login |
|---|---|---|
| `.clasp.family.json` | Your family's live Sheet | `-u hub` (the hub Google account) |
| `.clasp.staging.json` | A throwaway copy for [docs/SMOKE.md](docs/SMOKE.md) | `-u hub` |

These files are gitignored. To set up a target once:

```sh
npx -y @google/clasp@3.4.1 -u hub login        # sign in as the hub account
npm run build
npx -y @google/clasp@3.4.1 -u hub create --type sheets --title "Family Hub staging" --rootDir dist
mv .clasp.json .clasp.staging.json             # or .clasp.family.json
```

Then push with `npm run push:staging` or `npm run push:family`. Each runs typecheck, tests and the build first.
