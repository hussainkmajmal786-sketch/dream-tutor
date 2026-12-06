# Shared library

Open-licence reference text that fills gaps in a student's own notes. Each entry in
`manifest.json` names a Wikipedia article for a subject. The loader stores it as
CC BY-SA 4.0 with an attribution line (article title, revision permalink, licence), and
lessons that quote it must show that line.

```bash
npm run library:load                      # all entries
npm run library:load -- --only PBECT404   # one subject
```

- Import the subject's syllabus first (`syllabus/README.md`), so library chunks map to topics.
- Re-loading an article replaces its chunks. Articles are fetched live, so a reload picks up edits.
- The list is a starting point chosen for the ECE S4 subjects. Check it against the verified
  syllabus and add or remove articles to match the modules. GBMAT401 has no entries yet,
  because its syllabus content hasn't been confirmed.
