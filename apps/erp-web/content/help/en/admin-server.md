# Your server: updates and backups

For the person who looks after the server the ERP runs on (your own server or VPS). If the ERP runs in our cloud, we do all of this for you.

## The server tool {#nexus-tool}

The ERP is installed and looked after with one command, `nexus`, run on the server as an administrator (`sudo`). The most useful commands:

| Command | What it does |
|---|---|
| `nexus status` | Version, services, licence and the latest backup |
| `nexus doctor` | Checks the server, the running ERP and the backups, and says what to fix |
| `nexus backup now` | Takes a backup now (kept until you delete it) |
| `nexus backup list` | Lists the backups on this server |
| `nexus update` | Updates to the next release now |
| `nexus support-token` | Writes a support bundle (passwords removed) and prints a code to give us |

`nexus help` and `nexus backup help` list everything.

## Updates {#updates}

Updates install themselves at night (03:30, Dhaka time). Each update:

1. shows a maintenance page to users for a few minutes;
2. takes a backup first — no backup, no update;
3. switches to the new version and checks that everything is healthy;
4. if anything fails, goes back to the previous version and restores the backup automatically.

The update history is also visible to our support team. To switch nightly updates off, set `NEXUS_AUTO_UPDATE=false` in the `.env` file of the install folder (`/opt/nexus`); you then run `nexus update` yourself at a quiet time.

## Backups {#backups}

- A backup runs every night (02:00 by default; `nexus backup schedule --time 01:30` moves it).
- Kept: 14 daily, 8 weekly and 12 monthly backups, plus the last 3 taken before updates.
- Once a week a backup is restored into a scratch database to prove it works.
- **Offsite copy**: we strongly recommend copying backups to a storage bucket of your own (AWS S3, Wasabi, Backblaze B2, Cloudflare R2 or similar). They are encrypted before they leave the server. Set it up with `nexus backup offsite setup …`; it prints a **backup key once** — keep it somewhere safe away from the server, because the copies can't be opened without it.

## Restoring {#restore}

`nexus backup restore <id>` puts a backup back, after asking for confirmation. **Everything entered after that backup is lost**, so call us first unless the situation is clear. To restore from the offsite copy (for example on a new server), use `nexus backup fetch <id>` with the backup key.

## When something is wrong {#trouble}

1. Run `nexus doctor` and read its hints.
2. Check the disk: backups need free space.
3. Run `nexus support-token` and send us the code it prints with a short description of the problem.
