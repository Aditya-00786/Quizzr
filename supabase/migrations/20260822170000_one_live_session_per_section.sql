-- ---------------------------------------------------------------------------
-- A deleted session must stop occupying its section's slot.
--
-- Reported: delete both sessions of a quiz, and the panel still shows both
-- sections as opened with no way to start. Two causes, and this is the second
-- and worse one — the first was a client-side filter that never ran.
--
-- Sessions are SOFT deleted (deleted_at / deleted_by / delete_reason, so a
-- deletion is auditable and reversible). But the uniqueness rule was
--
--   unique (quiz_id, section_id)
--
-- which counts soft-deleted rows. So deleting a section's session permanently
-- consumed that section's only slot: re-opening it failed with a duplicate key
-- error, and the section could never run the quiz again. Reproduced before
-- changing anything.
--
-- The rule that was meant is "one LIVE session per section per quiz", which is a
-- partial unique index. Deleted rows stop competing, and a deleted session can
-- still be restored — restoring one while another is live would now be refused,
-- which is correct: two live sessions for one section is the state the rule
-- exists to prevent.
--
-- join_code stays globally unique, deleted rows included, deliberately. A code
-- read off a projector and typed later should never resurrect into a different
-- session; better that it stays spent.
-- ---------------------------------------------------------------------------

alter table public.sessions
  drop constraint if exists sessions_quiz_id_section_id_key;

create unique index if not exists sessions_one_live_per_section
  on public.sessions (quiz_id, section_id)
  where deleted_at is null;

comment on index public.sessions_one_live_per_section is
  'One live session per section per quiz. Partial so that soft-deleted sessions '
  'release the slot and the section can be opened again.';
