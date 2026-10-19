# Deploy targets

Each target has its own folder and its own `.clasp.json`, so a push can only reach the script that folder names. `clasp -u <name>` chooses which Google login to use, not which script.

| Folder | What it is | Login |
|---|---|---|
| `deploy/family/` | Your family's live Sheet | `clasp -u hub` (the hub Google account) |
| `deploy/staging/` | A throwaway copy for `docs/SMOKE.md` | `clasp -u hub` |

Set up a target once:

```sh
npx -y @google/clasp@3.4.1 -u hub login                       # sign in as the hub account
mkdir -p deploy/staging && cd deploy/staging
npx -y @google/clasp@3.4.1 -u hub create --type sheets --title "Family Hub staging" --rootDir ../../dist
```

`clasp create` writes `.clasp.json` here. These files are gitignored. Then push with `npm run push:staging` or `npm run push:family`.
