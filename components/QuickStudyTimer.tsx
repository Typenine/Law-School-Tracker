"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { Course, SemesterInfo, Task } from "@/lib/types";
import { apiFetch } from "@/lib/apiClient";
import { notifySessionsChanged } from "@/lib/sessionsBus";
import { notifyToast } from "@/lib/toastBus";

type Action = "partial" | "finish";
type Timer = {
  elapsedMs: number;
  creditedMinutes: number;
  running: boolean;
  startedAt?: number;
  subject?: string;
  description?: string;
  semester?: string;
  category?: string;
  linkedTaskId?: string;
};
const STORAGE_KEY = "quickStudyTimerV1";
const EMPTY: Timer = { elapsedMs: 0, creditedMinutes: 0, running: false };

function restore(): Timer {
  if (typeof window === "undefined") return { ...EMPTY };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object") return { ...EMPTY };
    const startedAt = Number(saved.startedAt);
    return {
      elapsedMs: Math.max(0, Number(saved.elapsedMs) || 0),
      creditedMinutes: Math.max(0, Number(saved.creditedMinutes) || 0),
      running: saved.running === true && Number.isFinite(startedAt) && startedAt > 0,
      startedAt: Number.isFinite(startedAt) && startedAt > 0 ? startedAt : undefined,
      subject: typeof saved.subject === "string" ? saved.subject : "",
      description: typeof saved.description === "string" ? saved.description : "",
      semester: typeof saved.semester === "string" ? saved.semester : "",
      category: typeof saved.category === "string" ? saved.category : "other",
      linkedTaskId: typeof saved.linkedTaskId === "string" ? saved.linkedTaskId : "",
    };
  } catch {
    return { ...EMPTY };
  }
}
function elapsed(t: Timer): number {
  return t.elapsedMs + (t.running ? Math.max(0, Date.now() - (t.startedAt || Date.now())) : 0);
}
function stopped(t: Timer): Timer {
  return { ...t, elapsedMs: elapsed(t), running: false, startedAt: undefined };
}
function durationLabel(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60), m = total % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
function clock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  return h ? h + ":" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0") :
    String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
}

export type TimerPlacement = "before-up-next" | "after-up-next" | "after-task-list" | "sidebar";
const POSITIONS: { value: TimerPlacement; label: string }[] = [
  { value: "before-up-next", label: "Above next task" },
  { value: "after-up-next", label: "Below next task" },
  { value: "after-task-list", label: "Below task list" },
  { value: "sidebar", label: "Right sidebar" },
];
const CATEGORIES = [
  { value: "reading", label: "Reading" },
  { value: "assignment", label: "Assignment" },
  { value: "outline", label: "Outlining" },
  { value: "practice", label: "Practice questions" },
  { value: "review", label: "Review" },
  { value: "exam-prep", label: "Exam preparation" },
  { value: "research", label: "Research" },
  { value: "other", label: "Other" },
];
export default function QuickStudyTimer({ courses, placement, onPlacementChange }: {
  courses: Course[];
  placement: TimerPlacement;
  onPlacementChange: (value: TimerPlacement) => void;
}) {
  const [timer, setTimer] = useState<Timer>(EMPTY);
  const [ready, setReady] = useState(false);
  const [tick, setTick] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [adjustingTime, setAdjustingTime] = useState(false);
  const [adjustHours, setAdjustHours] = useState("0");
  const [adjustMinutes, setAdjustMinutes] = useState("0");
  const [adjustError, setAdjustError] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [semester, setSemester] = useState("");
  const [category, setCategory] = useState("other");
  const [linkedTaskId, setLinkedTaskId] = useState("");
  const [assignments, setAssignments] = useState<Task[]>([]);
  const [currentSemester, setCurrentSemester] = useState("");
  const [configuredSemesters, setConfiguredSemesters] = useState<SemesterInfo[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const saved = restore();
    setTimer(saved);
    setSubject(saved.subject || "");
    setDescription(saved.description || "");
    setSemester(saved.semester || "");
    setCategory(saved.category || "other");
    setLinkedTaskId(saved.linkedTaskId || "");
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(timer)); } catch {}
  }, [timer, ready]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue || action || saving) return;
      const saved = restore();
      setTimer(saved);
      setSubject(saved.subject || "");
      setDescription(saved.description || "");
      setSemester(saved.semester || "");
      setCategory(saved.category || "other");
      setLinkedTaskId(saved.linkedTaskId || "");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [action, saving]);
  useEffect(() => {
    if (!timer.running) return;
    const id = window.setInterval(() => setTick(v => v + 1), 1000);
    return () => clearInterval(id);
  }, [timer.running]);

  useEffect(() => {
    let active = true;
    apiFetch<{ term: { season: string; year: number }; semesters: SemesterInfo[] }>("/api/semesters/current")
      .then(data => {
        if (!active || !data.term) return;
        const resolved = data.term.season + " " + data.term.year;
        setCurrentSemester(resolved);
        setConfiguredSemesters(Array.isArray(data.semesters) ? data.semesters : []);
        setSemester(prev => prev || resolved);
      }).catch(() => {});
    return () => { active = false; };
  }, []);
  const semesterOptions = useMemo(() => {
    const values = new Set<string>();
    if (currentSemester) values.add(currentSemester);
    if (semester) values.add(semester);
    for (const term of configuredSemesters) values.add(term.season + " " + term.year);
    for (const course of courses) if (course.semester && course.year) values.add(course.semester + " " + course.year);
    return [...values].sort((a,b) => Number(b.match(/\d{4}$/)?.[0] || 0) - Number(a.match(/\d{4}$/)?.[0] || 0) || a.localeCompare(b));
  }, [courses, configuredSemesters, currentSemester, semester]);
  const matchingCourses = useMemo(() => {
    const match = /^(Spring|Summer|Fall|Winter)\s+(\d{4})$/.exec(semester);
    if (!match) return [];
    return courses.filter(c => c.semester === match[1] && Number(c.year) === Number(match[2])).sort((a,b) => a.title.localeCompare(b.title));
  }, [courses, semester]);
  const selectedCourse = matchingCourses.some(c => c.title === subject);
  const relevantAssignments = useMemo(() => assignments.filter(task => task.status === 'todo'
    && (!selectedCourse || task.course === subject)
    && (!semester || matchingCourses.some(course => course.title === task.course))), [assignments, selectedCourse, subject, semester, matchingCourses]);
  useEffect(() => {
    let live = true;
    void apiFetch<{ tasks: Task[] }>('/api/tasks').then(data => { if (live) setAssignments(Array.isArray(data.tasks) ? data.tasks : []); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  void tick;
  const ms = elapsed(timer);
  // Round the overall elapsed time, not each pause, to prevent duplicate minutes.
  const minutesToLog = Math.max(0, Math.round(ms / 60000) - timer.creditedMinutes);
  const hasTime = ms > 0;
  const secondary = "rounded-lg border border-[#2c4a70] px-4 py-2 text-sm text-[#dce8f6] hover:bg-[#162d4d] disabled:opacity-40";
  const field = "w-full rounded-lg border border-[#2c4a70] bg-[#081629] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#59a8ef]";

  function start() {
    if (!ready || action || adjustingTime) return;
    setTimer(t => t.running ? t : { ...t, running: true, startedAt: Date.now() });
  }
  // Pausing never saves or opens a form. The time stays in the local timer
  // until the user chooses Partial finish or Finish study session.
  function pause() {
    if (!ready || !timer.running) return;
    setTimer(t => stopped(t));
  }
  function beginAdjustment() {
    if (!ready || !hasTime || action || saving) return;
    const stoppedTimer = stopped(timer);
    const total = Math.round(stoppedTimer.elapsedMs / 60000);
    setTimer(stoppedTimer);
    setAdjustHours(String(Math.floor(total / 60)));
    setAdjustMinutes(String(total % 60));
    setAdjustError("");
    setAdjustingTime(true);
  }
  function applyAdjustment() {
    const hours = Number(adjustHours);
    const minutes = Number(adjustMinutes);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 999 || minutes < 0 || minutes > 59) {
      setAdjustError("Enter whole hours and minutes (0–59).");
      return;
    }
    const total = hours * 60 + minutes;
    if (total < timer.creditedMinutes) {
      setAdjustError("You already logged " + durationLabel(timer.creditedMinutes) + " from this timer. The total cannot be lower.");
      return;
    }
    setTimer(t => ({ ...stopped(t), elapsedMs: total * 60000 }));
    setAdjustingTime(false);
    setAdjustError("");
  }
  function openLog(mode: Action) {
    if (!ready || !hasTime || action || adjustingTime) return;
    setTimer(t => stopped(t));
    setAction(mode);
    setError("");
  }
  function discard() {
    if (!window.confirm("Discard this timer? Unlogged study time will be lost.")) return;
    setTimer({ ...EMPTY, subject, description, semester, category, linkedTaskId });
  }
  async function saveLog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || saving) return;
    const cleanSubject = subject.trim().replace(/[\[\]\r\n]/g, "").slice(0, 90);
    const cleanDescription = description.trim().slice(0, 600);
    const cleanSemester = semester.trim();
    const minutes = Math.max(0, Math.round(timer.elapsedMs / 60000) - timer.creditedMinutes);
    if (!cleanSubject || !cleanDescription || !cleanSemester) { setError("Select a semester, subject and describe your work."); return; }
    if (minutes < 1) { setError("Less than a minute remains to log. Resume the timer to record more time."); return; }
    setSaving(true);
    setError("");
    try {
      const status = action === "partial" ? "Partially finished" : "Finished";
      // Existing Study Log recognizes [Course] in notes for sessions with no task.
      await apiFetch("/api/sessions", {
        method: "POST",
        body: { taskId: linkedTaskId || null, minutes, focus: null, activity: category, semester: cleanSemester,
          notes: "[" + cleanSubject + "] " + cleanDescription + " (" + status + ")" },
      });
      setSubject(cleanSubject);
      setDescription(cleanDescription);
      setTimer({ ...EMPTY, subject: cleanSubject, description: cleanDescription, semester: currentSemester || cleanSemester, category, linkedTaskId: "" });
      setLinkedTaskId("");
      setSemester(currentSemester || cleanSemester);
      setSubject("");
      setDescription("");
      notifySessionsChanged();
      notifyToast({ kind: "success", message: action === "partial" ? "Partial study session saved." : "Study session completed." });
      setAction(null);
    } catch (err: any) {
      setError(err?.message || "Could not save your study time. Your timer is preserved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="dash-card mb-5 p-5 sm:p-6" aria-label="Quick study timer">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="dash-eyebrow">Unscheduled study</div>
          <h2 className="mt-1 text-xl font-semibold text-white">Quick study timer</h2>
          <p className="mt-1 text-sm text-[#9bb9dd]">Track study time without a task or scheduled start and end time.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs text-[#9bb9dd]">Position
            <select aria-label="Timer position" value={placement} onChange={e => onPlacementChange(e.target.value as TimerPlacement)} className="mt-1 block w-full rounded-md border border-[#2c4a70] bg-[#081629] px-2 py-1.5 text-xs text-white">
              {POSITIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <div className="text-3xl sm:text-4xl font-semibold tabular-nums text-white">{clock(ms)}</div>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {!timer.running ? (
          <button type="button" onClick={start} disabled={!ready || adjustingTime} className="rounded-lg bg-[#ffcc00] px-5 py-2.5 font-semibold text-[#06152b] hover:bg-[#ffdb4d] disabled:opacity-40">
            {hasTime ? "Resume" : "Start timer"}
          </button>
        ) : <button type="button" onClick={pause} className={secondary}>Pause</button>}
        {hasTime ? (
          <>
            <button type="button" onClick={() => openLog("partial")} disabled={adjustingTime} className={secondary}>Partial finish</button>
            <button type="button" onClick={() => openLog("finish")} disabled={adjustingTime} className="rounded-lg border border-[#2f6f58] bg-[#0e2a20] px-4 py-2 text-sm font-medium text-[#9be3bd] hover:bg-[#173b2d] disabled:opacity-40">Finish study session</button>
            <button type="button" onClick={beginAdjustment} disabled={adjustingTime} className={secondary}>Adjust time</button>
            {!timer.running && !adjustingTime ? <button type="button" onClick={discard} className="ml-auto text-xs text-[#8da7c5] underline hover:text-white">Discard timer</button> : null}
          </>
        ) : null}
      </div>
      {adjustingTime && (
        <div className="mt-4 rounded-lg border border-[#2c4a70] bg-[#0b1b30] p-4 space-y-3" aria-label="Adjust timer duration">
          <p className="text-sm text-[#dce8f6]">Correct the timer to the time you actually studied. The timer is paused while you edit it.</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-[#9bb9dd]">Hours
              <input type="number" inputMode="numeric" min={0} max={999} step={1} value={adjustHours} onChange={e => setAdjustHours(e.target.value)} className={field + " mt-1 w-24"} />
            </label>
            <label className="text-xs text-[#9bb9dd]">Minutes
              <input type="number" inputMode="numeric" min={0} max={59} step={1} value={adjustMinutes} onChange={e => setAdjustMinutes(e.target.value)} className={field + " mt-1 w-24"} />
            </label>
            <button type="button" onClick={applyAdjustment} className="rounded-lg bg-[#ffcc00] px-4 py-2.5 text-sm font-semibold text-[#06152b]">Save time</button>
            <button type="button" onClick={() => { setAdjustingTime(false); setAdjustError(""); }} className={secondary}>Cancel</button>
          </div>
          {adjustError && <p className="text-sm text-rose-300" role="alert">{adjustError}</p>}
        </div>
      )}
      <p className="mt-3 text-xs text-[#8da7c5]">{timer.running ? "Timer running, including when you leave this page." : hasTime ? "Paused. Resume, adjust your time, or finish to log it." : "Start whenever you are ready."}{timer.creditedMinutes ? " " + durationLabel(timer.creditedMinutes) + " already logged." : ""}</p>
      {action ? (
        <div role="dialog" aria-modal="true" aria-labelledby="quick-study-dialog-title" className="fixed inset-0 z-[20000] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/75" onClick={() => { if (!saving) setAction(null); }} />
          <form onSubmit={saveLog} className="relative z-10 w-full max-w-md space-y-4 rounded-xl border border-[#2c4a70] bg-[#0e1c2f] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="quick-study-dialog-title" className="text-lg font-semibold text-white">{action === "partial" ? "Log partial progress" : "Finish and log study time"}</h2>
                <p className="mt-1 text-sm text-[#9bb9dd]">{durationLabel(minutesToLog)} to record. No new task will be created. If the time is wrong, cancel and select Adjust time first.</p>
              </div>
              <button type="button" aria-label="Close" disabled={saving} onClick={() => setAction(null)} className="text-xl text-[#9bb9dd] hover:text-white">×</button>
            </div>
            <div>
              <label htmlFor="quick-study-semester" className="mb-1 block text-sm text-[#dce8f6]">Semester</label>
              <select id="quick-study-semester" required value={semester} onChange={e => { setSemester(e.target.value); setSubject(""); setLinkedTaskId(""); }} className={field}>
                <option value="" disabled>Select semester</option>
                {semesterOptions.map(value => <option key={value} value={value}>{value}{value === currentSemester ? " (Current)" : ""}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="quick-study-course" className="mb-1 block text-sm text-[#dce8f6]">Class or subject</label>
              <select id="quick-study-course" value={selectedCourse ? subject : "__other__"} onChange={e => { setSubject(e.target.value === "__other__" ? "" : e.target.value); setLinkedTaskId(""); }} className={field}>
                {matchingCourses.map(c => <option key={c.id} value={c.title}>{c.title}</option>)}
                <option value="__other__">Other / unlisted subject</option>
              </select>
              {!selectedCourse && <input autoFocus required maxLength={90} aria-label="Other subject" value={subject} onChange={e => setSubject(e.target.value)} placeholder={matchingCourses.length ? "Enter other subject" : "No classes for this semester. Enter a subject."} className={field + " mt-2"} />}
            </div>
            <div>
              <label htmlFor="quick-study-category" className="mb-1 block text-sm text-[#dce8f6]">Category</label>
              <select id="quick-study-category" required value={category} onChange={e => setCategory(e.target.value)} className={field}>
                {CATEGORIES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="quick-study-assignment" className="mb-1 block text-sm text-[#dce8f6]">Link to an existing assignment (optional)</label>
              <select id="quick-study-assignment" value={linkedTaskId} onChange={e => setLinkedTaskId(e.target.value)} className={field}>
                <option value="">No assignment link</option>
                {assignments.filter(t => t.id===linkedTaskId || relevantAssignments.some(a => a.id===t.id)).map(task =>
                  <option key={task.id} value={task.id}>{task.course ? task.course + ': ' : ''}{task.title}</option>)}
              </select>
              <p className="mt-1 text-xs text-[#8da7c5]">This associates the time with an assignment. It does not complete the task or reduce its remaining estimate.</p>
            </div>
            <div>
              <label htmlFor="quick-study-description" className="mb-1 block text-sm text-[#dce8f6]">What did you work on?</label>
              <textarea id="quick-study-description" required maxLength={600} rows={3} value={description} onChange={e => setDescription(e.target.value)} placeholder="e.g. Hearsay practice questions" className={field} />
            </div>
            {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
            <div className="flex justify-end gap-3">
              <button type="button" disabled={saving} onClick={() => setAction(null)} className={secondary}>Cancel</button>
              <button type="submit" disabled={saving || minutesToLog < 1} className="rounded-lg bg-[#ffcc00] px-4 py-2 text-sm font-semibold text-[#06152b] disabled:opacity-40">{saving ? "Saving..." : "Save " + durationLabel(minutesToLog)}</button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}
