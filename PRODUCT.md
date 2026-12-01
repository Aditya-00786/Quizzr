# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Students** at BITS Pilani Goa, on their own phones, sitting in a lecture hall during class. They join a live quiz with a code off the projector, pick an option, submit, and see whether they were right. Often one-handed, often on campus Wi-Fi, always under a countdown.
- **Instructors and TAs**, on a laptop at the front of the room. Between classes they build a question pool, set up quizzes and manage rosters and sections; during class they run a session (start, reveal, next, void, end) while the room watches the projector.
- **The room**, watching the projector from up to 15 m away: the question, the countdown, the distribution of answers, the leaderboard.

## Product Purpose

An instructor-paced live quizzing platform for in-class, graded multiple-choice quizzes. One staff member drives a server-authoritative state machine; the projector renders public state; each phone renders that student's private state. Success is a class of ~60 running a quiz with zero incidents where a student's answer is lost, mis-marked, or visible to someone it shouldn't be.

## Positioning

A graded instrument, not a game. The question appears only on the projector and the options only on the phone, so being in the room matters. Each section draws its own paper from a shared pool, so a leaked code or question hurts less. Standings are correct-of-delivered across quizzes with drop-lowest-n, and the published standing is authoritative over the live board.

## Operating Context

- Lecture halls with a projector at 1920x1080, often daylit.
- Student phones of every size and age, on congested campus Wi-Fi.
- Staff laptop at the lectern; the projector window runs under the same staff account and is never touched during class.
- Google sign-in restricted to the `goa.bits-pilani.ac.in` domain.

## Capabilities and Constraints

- Surfaces: student join and live session (`/`, `/join/:code`), student dashboard (`/me`: the courses they are on; `/my/:courseId`: each quiz sat in a course, their standing once published, the top 10; `/my/:courseId/quizzes/:quizId`: a quiz question by question, once published), staff admin (`/admin/...`: courses, sections, roster, question banks, quizzes, members, requests, standings, settings, analytics, results), live control (`/admin/sessions/:id`), projector (`/project/:id`).
- Stack: React 18 + Vite + TypeScript + Tailwind; Supabase. `ui/` may import only `core/` and `data/`.
- Questions and options render Markdown + LaTeX (KaTeX).
- Phone bundle budget 250 KB gzipped; the admin surface is lazy-loaded.
- Projector: question at least 44px, options at least 32px at 1920x1080, legible at 15 m.
- Students are shown by full name on the projector and boards.
- Leaderboard shows correct/total, never points.
- Focus rules, per quiz and on by default: from Start to the end a student stays on the quiz page, in full screen where the device allows it (not iPhones). The first 10 s after Start are a grace period. Away more than 10 s, or leaving more than 3 times, suspends them: the quiz then does not count for them (treated as missed) unless an instructor reinstates them from live control, during the quiz or after it, which counts it again with the answers they gave. The server applies the rules; a suspension is a deterrent, never a finding. Before the quiz every phone shows the standard instructions and the quiz's optional note to students, without the limits.

## Brand Commitments

- Quizzr is its own brand; no BITS logo or colours required.
- Bold, colourful and mature: confident colour and form, never childish or toy-like. The audience is university students, but the look need not borrow from campus life.
- The chosen direction is Bauhaus: primary colours, geometric shapes and heavy black rules on paper, applied to every surface (phone, projector and staff). DESIGN.md holds the system.
- Must not read as a generic SaaS dashboard: no stock admin template of grey cards and indigo buttons.
- Must not be austere or clinical: it should feel warm and finished, especially to students.
- Game-show energy and dark mode were offered as things to avoid and were not chosen, so neither is ruled out.

## Evidence on Hand

- Seeded demo course `DEMO-CS-F211` with realistic names and LaTeX questions (`scripts/seed-dev.mjs`).
- No logo, illustrations, photography, testimonials or usage metrics exist. Do not invent them.

## Product Principles

1. The room is the proof of presence: what belongs on the projector stays off the phone, and the reverse.
2. A student must always know what state they are in: choosing, submitted, waiting, right, wrong.
3. Staff controls are for a person being watched by a hundred people: nothing ambiguous, nothing that fires by accident.
4. Honest numbers: correct-of-delivered, provisional boards labelled as provisional.

## Accessibility & Inclusion

WCAG 2.1 AA. At least 4.5:1 contrast. Options distinguishable without colour: by their text, which is also the only reference shared between shuffled phones and the projector. Status never conveyed by colour alone.
