import { useRef, useState } from 'react';
import { C } from '../kit/theme';
import { LESSONS, type Lesson } from './learningLessons';

const progressKey = (lesson: Lesson) => `astraea.lesson.v1.${lesson.id}`;

function readProgress(lesson: Lesson) {
  try {
    const count = Number(localStorage.getItem(progressKey(lesson)));
    return Number.isInteger(count) && count >= 0 && count <= lesson.tasks.length ? count : 0;
  } catch {
    return 0;
  }
}

export function useLessonProgress() {
  const [counts, setCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(LESSONS.map(lesson => [lesson.id, readProgress(lesson)])));
  const [temporary, setTemporary] = useState(false);

  function update(lesson: Lesson, count: number) {
    setCounts(previous => ({ ...previous, [lesson.id]: count }));
    try {
      localStorage.setItem(progressKey(lesson), String(count));
    } catch {
      setTemporary(true);
    }
  }

  return { counts, temporary, update };
}

export function LearningLesson({ lesson, count, onChange }: {
  lesson: Lesson;
  count: number;
  onChange: (count: number) => void;
}) {
  const [feedback, setFeedback] = useState('');
  const status = useRef<HTMLDivElement>(null);
  const task = lesson.tasks[count];
  return (
    <section className="space-y-3 text-[12.5px]">
      <p style={{ color: C.muted }}>Practice only. These actions leave your workspace and library untouched.</p>
      <div ref={status} tabIndex={-1} role="status" aria-atomic="true" className="space-y-1">
        <p className="font-medium" style={{ color: C.accent }}>
          {task ? `Task ${count + 1} of ${lesson.tasks.length}` : 'Lesson complete'}
        </p>
        {feedback && <p>{feedback}</p>}
        {task && <h3 className="pt-1 font-medium">{task.prompt}</h3>}
      </div>
      {task && (
        <div className="grid gap-2">
          {task.actions.map(action => (
            <button key={action.label} type="button"
              className="rounded-md px-3 py-2 text-left hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.lineStrong}` }}
              onClick={() => {
                setFeedback(action.correct ? action.feedback : `Try again. ${action.feedback}`);
                if (action.correct) {
                  status.current?.focus();
                  onChange(count + 1);
                }
              }}>
              {action.label}
            </button>
          ))}
        </div>
      )}
      {count > 0 && (
        <button type="button" className="py-1 underline" style={{ color: C.muted }}
          onClick={() => { status.current?.focus(); setFeedback(''); onChange(0); }}>
          {task ? 'Restart lesson' : 'Practice again'}
        </button>
      )}
    </section>
  );
}
