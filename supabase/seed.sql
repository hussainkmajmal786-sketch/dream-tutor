-- KTU · ECE · S4 subject catalogue (2024 scheme).
-- PROVISIONAL: these codes came from a third-party syllabus index on 2026-12-06,
-- because the official KTU PDF could not be fetched from the build environment.
-- Check each row against the official KTU 2024-scheme ECE S4 syllabus, add the
-- missing core courses, then set verified = true.
insert into public.subjects (code, name, verified, sort) values
  ('GBMAT401', 'Mathematics for Electrical Science – 4', false, 10),
  ('PBECT404', 'Microcontrollers', false, 40),
  ('PEECT411', 'Instrumentation (elective)', false, 110),
  ('PEECT412', 'Power Electronics (elective)', false, 120),
  ('PEECT413', 'Machine Learning (elective)', false, 130)
on conflict (code) do update set name = excluded.name, sort = excluded.sort;
