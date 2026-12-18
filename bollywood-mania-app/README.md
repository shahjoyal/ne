# Bollywood Mania

A birthday party quiz game. Host mode lets you add, edit and delete everything. Game mode runs the four rounds on the TV.

- Round 1: guess the movie from a scene (image)
- Round 2: guess the hero from the entry song (mp3)
- Round 3: guess the movie from a musical scene (image)
- Round 4: guess the couple (two boxes of mixed names, random couples each turn, timed)
- Players or groups, points per round, and a leaderboard per round. On equal points, the faster Round 4 time wins.

Where things are stored:

| What | Where |
| --- | --- |
| Answers, couples, player names, points, leaderboard | MongoDB |
| Images and MP3s | A GitHub repository (the server uploads them with your token) |

The token and the database address stay on the server. They are never sent to the browser.

## 1. Set up the keys

1. Copy `.env.example` to `.env`.
2. Fill in:
   - `APP_PASSWORD`: the password you will type to open the app. The whole app, including Game mode, is behind it so guests cannot read the answers.
   - `SESSION_SECRET`: any long random text.
   - `MONGODB_URI`: your connection string. In MongoDB Atlas: Database, Connect, Drivers. Allow your host's address under Network Access (to allow any host, use `0.0.0.0/0`).
   - `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BRANCH`, `GITHUB_MEDIA_DIR`: create an empty repository (private is fine), then a fine-grained token at github.com/settings/personal-access-tokens with access to only that repository and **Contents: Read and write**. The repository needs at least one commit (tick "Add a README" when creating it).

Leave `MONGODB_URI` or `GITHUB_TOKEN` empty to test without them: data then goes to `data/db.json` and files to `data/uploads`. Start-up prints which storage is in use, and Host mode shows it too.

## 2. Run it on your computer

```
npm install
npm start
```

Open http://localhost:3000 and log in.

## 3. Put it online (Render, free plan)

1. Push this folder to a GitHub repository (`.env` is ignored, so your secrets stay out).
2. On render.com: New, Web Service, pick the repository. Build command `npm install`, start command `npm start`.
3. Under Environment, add the same variables you put in `.env`.
4. Open the URL Render gives you, log in, and set up the party.

On the free plan the service sleeps when idle, so open it a few minutes before the party.

## Using it

- **Host mode**: pick several images or MP3s at once to create cards, type each answer, replace or remove any card. Add players or groups, set points per round, edit the couples list. Changes save by themselves (the status in the top bar says "All changes saved").
- **Game mode**: Reveal answer, then tap who got it right. Leaderboard shows overall scores at any time.
- **Reset all scores** clears points and times and starts the couple sets fresh.
- Files are named with a timestamp, so uploading the same picture twice never overwrites anything. Deleting a card also deletes its file from the repository.

## Notes

- Uploads: images (jpg, png, webp, gif) and audio (mp3, wav, ogg, m4a, aac), up to 30 MB each (`MAX_UPLOAD_MB`).
- Too many wrong passwords from one address are blocked for 10 minutes.
- Files are streamed through the server, so a private repository works and the token is never exposed.
