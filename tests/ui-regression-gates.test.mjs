import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

describe('critical workflows must survive UI edits', () => {
  it('the task workspace loads primary records independently of optional requests', () => {
    const source = read('components/TaskWorkspaceV2.tsx');
    assert.match(source, /await apiFetch<WorkspaceResponse>\('\/api\/tasks\/workspace'\)/);
    assert.doesNotMatch(source, /const \[workspace,\s*sessionResponse,\s*notesResponse\] = await Promise\.all/);
    assert.match(source, /setData\(workspace\)/);
  });
  it('This Week distinguishes loading and API errors from an empty backlog', () => {
    const source = read('app/week-plan/page.tsx');
    assert.match(source, /tasksLoading && !tasks\.length/);
    assert.match(source, /tasksError && !tasks\.length/);
    assert.match(source, /noTasksToPlan/);
  });
  it('one schedule persistence mechanism is used by This Week', () => {
    const source = read('app/week-plan/page.tsx');
    assert.match(source, /useSchedule\(\)/);
    assert.doesNotMatch(source, /\/\/ Debounced server save for blocks/);
    assert.doesNotMatch(source, /saveBlocksNow/);
    const hook = read('lib/useSchedule.ts');
    assert.match(hook, /saveStatus/);
    assert.match(hook, /apiFetch\('\/api\/schedule', \{ method: 'PUT'/);
  });
  it('scheduled work is reversible and calendar detail is available', () => {
    const source = read('app/week-plan/page.tsx');
    assert.match(source, /function clearThisWeek\(\)/);
    assert.match(source, /snapshot\('Clear week'\)/);
    assert.match(source, /Undo \{undoLabel/);
    assert.match(source, /Expanded day details/);
    assert.match(source, /availabilityExpanded/);
  });
  it('final countdown uses actual exam events rather than course end dates', () => {
    const today = read('app/page.tsx');
    assert.match(today, /firstFinal: daysUntil\(firstFinal\?\.date \|\| null, today\)/);
    assert.doesNotMatch(today, /fallbackFinal/);
    assert.match(today, /Last day of class/);
    const calendar = read('app/calendar/page.tsx');
    assert.match(calendar, /Upcoming finals/);
    assert.match(calendar, /editCalendarEvent/);
    assert.match(calendar, /editingEventId \? 'PATCH' : 'POST'/);
  });
  it('task and quick-timer progress display hours and minutes rather than raw minutes', () => {
    const today = read('app/page.tsx');
    assert.match(today, /minutesLabel\(sessionMinutesByTask\.get\(upTask\.id\) \|\| 0\)\} logged/);
    const timer = read('components/QuickStudyTimer.tsx');
    assert.match(timer, /durationLabel\(timer\.creditedMinutes\) \+ " already logged/);
    assert.match(timer, /durationLabel\(minutesToLog\)\} to record/);
    assert.match(timer, /"Save " \+ durationLabel\(minutesToLog\)/);
  });
  it('Today displays completed work and logged study separately', () => {
    const source = read('app/page.tsx');
    assert.match(source, /completedTodayTasks/);
    assert.match(source, /completedTodaySessions/);
    assert.match(source, /Completed today/);
  });
  it('partial progress clears credited task timer and zero-minute finish creates no session', () => {
    const today = read('app/page.tsx');
    const submit = today.slice(today.indexOf('async function submitLog'), today.indexOf('async function submitLog') + 1500);
    assert.match(submit, /delete next\[logTask\.id\]/);
    assert.doesNotMatch(submit, /if \(!data\.isPartial\) \{\s*setTimers/);
    const modal = read('components/LogModal.tsx');
    assert.match(modal, /Additional time spent/);
    assert.match(modal, /mode === 'partial' && mins === 0/);
    const route = read('app/api/tasks/[id]/progress/route.ts');
    assert.match(route, /parsed\.data\.minutes === 0/);
    assert.match(route, /completeTaskWithoutSession\(id, completedAt\)/);
    assert.match(route, /session: null/);
    assert.doesNotMatch(route, /if \(done\) await clearStoredTaskTimer/);
  });
  it('daily study history links to actual sessions and allows date corrections', () => {
    const log = read('app/log/page.tsx');
    assert.match(log, /Date worked \(Central time\)/);
    assert.match(log, /patch\.when = moveSessionDate/);
    assert.match(log, /Daily study history/);
    assert.match(log, /setFrom\(day\);\s*setTo\(day\);/);
    assert.match(log, /r\.taskTitle/);
    assert.match(read('app/week-plan/page.tsx'), /Actual study sessions/);
    assert.match(read('app/page.tsx'), /\/log\?day=/);
  });
  it('Study Log can adjust semester and link a prior session to an assignment', () => {
    const page = read('app/log/page.tsx');
    assert.match(page, /semesterFilter !== 'all'/);
    assert.match(page, /patch\.semester = editSemester/);
    assert.match(page, /patch\.taskId = editTaskId/);
    const route = read('app/api/sessions/[id]/route.ts');
    assert.match(route, /parsed\.data\.taskId/);
    const storage = read('lib/storage.ts');
    assert.match(storage, /push\('task_id', patch\.taskId\)/);
  });
  it('standalone timer finish does not mislabel study as completed assignment', () => {
    const source = read('components/QuickStudyTimer.tsx');
    assert.match(source, /Finish study session/);
    assert.match(source, /linkedTaskId \|\| null/);
    assert.match(source, /does not complete the task/);
  });
  it('pausing a quick timer only freezes elapsed time and does not open logging', () => {
    const source = read('components/QuickStudyTimer.tsx');
    assert.match(source, /function pause\(\)\s*\{[\s\S]*?setTimer\(t => stopped\(t\)\)/);
    assert.match(source, /onClick=\{pause\}/);
    assert.doesNotMatch(source, /openLog\(["']pause["']\)/);
    assert.match(source, /type Action = "partial" \| "finish"/);
  });
  it('quick timer lets the user correct elapsed time before partial/finish', () => {
    const source = read('components/QuickStudyTimer.tsx');
    assert.match(source, /function beginAdjustment\(\)/);
    assert.match(source, /function applyAdjustment\(\)/);
    assert.match(source, /elapsedMs: total \* 60000/);
    assert.match(source, /total < timer\.creditedMinutes/);
    assert.match(source, />Adjust time<\/button>/);
  });
  it('individual day overages are neutral and never require a confirmation', () => {
    const source = read('app/week-plan/page.tsx');
    assert.doesNotMatch(source, /window\.confirm\(['"]Exceeds/);
    assert.doesNotMatch(source, /overBy>0\?'border-rose/);
    assert.match(source, /beyond usual availability for this day/);
    assert.match(source, /border border-\[#1b2344\]/);
  });
});
