# Syllabus files

One JSON file per subject, e.g. `PBECT404.json`. Topics map each note chunk to the syllabus,
so a lesson can say which module a page belongs to.

```json
{
  "subject_code": "PBECT404",
  "scheme": "2024",
  "source_url": "https://ktu.edu.in/...",
  "modules": [
    { "module": 1, "title": "…", "topics": [{ "code": "M1.1", "title": "…", "description": "optional sub-points" }] }
  ]
}
```

## Workflow

1. Download the official KTU syllabus PDF for the course.
2. Draft: `npm run syllabus:draft -- course.pdf PBECT404 --url <pdf url> > syllabus/PBECT404.json`
   (needs `GEMINI_API_KEY`; about one cheap Gemini call).
3. **Check every module and topic against the PDF** and fix the file. The draft is a starting point only.
4. Import: `npm run syllabus:import -- syllabus/PBECT404.json` (needs `DATABASE_URL`, `GEMINI_API_KEY`).
   Topics land with `verified = false`. Re-running is safe: it updates topics, removes ones you
   deleted from the file, and re-maps existing note chunks.
5. After a second person has checked the imported topics, set `verified = true` for that subject.

No syllabus files are committed yet, because the official KTU site couldn't be reached from the
build environment. Nothing here is guessed.
