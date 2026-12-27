import {
  buildQuestion,
  type CardScheduler,
  type Question,
  type QuestionMode,
  type Rng,
} from '@julia-studyfox/core';
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '../../components/Button.tsx';
import { useDb } from '../../components/DbContext.tsx';
import { SelectField } from '../../components/Field.tsx';
import { Markdown } from '../../components/Markdown.tsx';
import { useToast } from '../../components/Toast.tsx';
import { notifyStudySessionEnded } from '../../lib/appEvents.ts';
import { formatDateTime, formatInterval } from '../../lib/format.ts';
import { isTextEntry, useWindowKeydown } from '../../lib/hooks.ts';
import { useGemsEnabled, useLedger } from '../gems/hooks.ts';
import { isFirstTryToday, spendHint } from '../gems/wallet.ts';
import { GemIcon } from '../../components/icons.tsx';
import { QUESTION_MODES, type StudySettings } from '../settings/studySettings.ts';
import { applyAnswer, commitAnswer, undoAnswer, type AppliedAnswer } from './answer.ts';
import { actionBar, keyHint } from './actionBar.ts';
import { maxHints } from './hints.ts';
import { QuestionPanel, judge, type AnswerResult, type Verdict } from './QuestionPanel.tsx';
import type { QueueItem, StudyQueue } from './queue.ts';
import {
  currentItem,
  isFinished,
  recordAnswer,
  remaining,
  startSession,
  summarise,
  undoLast,
  type SessionState,
} from './session.ts';

export interface StudySessionProps {
  queue: Pick<StudyQueue, 'items' | 'dueCount' | 'newCount' | 'poolFor'>;
  settings: StudySettings;
  scheduler: CardScheduler;
  title: string;
  now?: () => number;
  rng?: Rng;
  onExit: () => void;
  /** The summary's exit button; "Back to decks" when omitted. */
  exitLabel?: string;
  onRestart?: () => void;
}

interface Feedback {
  question: Exclude<Question, { kind: 'flashcard' }>;
  result: AnswerResult;
  verdict: Verdict;
  nextDue: number;
  gems: number;
}

interface View {
  session: SessionState;
  question: Question | null;
  feedback: Feedback | null;
  ended: boolean;
}

export function StudySession({
  queue,
  settings,
  scheduler,
  title,
  now = Date.now,
  rng,
  onExit,
  exitLabel,
  onRestart,
}: StudySessionProps) {
  const { t } = useTranslation('study');
  const db = useDb();
  const toast = useToast();
  const shownAt = useRef(0);
  const [busy, setBusy] = useState(false);
  // Changing the style mid-session is local to the session; the saved default lives in Settings.
  const [mode, setMode] = useState<QuestionMode>(settings.questionMode);
  const [styleOpen, setStyleOpen] = useState(false);
  const styleButton = useRef<HTMLButtonElement>(null);
  const gemsOn = useGemsEnabled() === true;
  const hintsLeft = useLedger()?.inventory.hint ?? 0;
  const [hint, setHint] = useState({ key: '', level: 0 });

  const makeQuestion = (
    item: QueueItem | undefined,
    style: QuestionMode = mode,
  ): Question | null => {
    if (!item) return null;
    shownAt.current = now();
    return buildQuestion({
      card: item.card,
      mode: style,
      ...(item.schedule
        ? { schedule: { reps: item.schedule.reps, stability: item.schedule.stability } }
        : {}),
      distractorPool: queue.poolFor(item.card.deckId),
      ...(rng ? { rng } : {}),
    });
  };

  const [view, setView] = useState<View>(() => {
    const session = startSession(queue.items);
    return { session, question: makeQuestion(currentItem(session)), feedback: null, ended: false };
  });

  const item = currentItem(view.session);
  const finished = view.ended || (isFinished(view.session) && view.feedback === null);
  const questionKey = `${view.session.index}:${view.session.answers.length}:${mode}`;
  const hintLevel = hint.key === questionKey ? hint.level : 0;

  const takeHint = async () => {
    if (busy || !item || !view.question) return;
    setBusy(true);
    try {
      if (await spendHint(db, item.card.id, now())) {
        setHint({ key: questionKey, level: hintLevel + 1 });
      } else {
        toast(t('hint.none'), 'info');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async (result: AnswerResult) => {
    if (busy || !item || !view.question) return;
    setBusy(true);
    try {
      const verdict = judge(view.question, result);
      const at = now();
      const hinted = hintLevel > 0;
      const earnsGem =
        verdict.correct &&
        !hinted &&
        view.question.kind !== 'flashcard' &&
        (await isFirstTryToday(db, item.card.id, at));
      const applied: AppliedAnswer = applyAnswer(scheduler, {
        card: item.card,
        schedule: item.schedule,
        rating: verdict.rating,
        questionKind: view.question.kind,
        correct: verdict.correct,
        durationMs: at - shownAt.current,
        now: at,
        hinted,
      });
      await commitAnswer(db, applied);
      const session = recordAnswer(view.session, applied);
      const answered = view.question;
      setView({
        session,
        question: makeQuestion(currentItem(session)),
        feedback:
          answered.kind === 'flashcard'
            ? null
            : {
                question: answered,
                result,
                verdict,
                nextDue: applied.schedule.due,
                gems: earnsGem ? 1 : 0,
              },
        ended: false,
      });
    } catch (e) {
      toast(
        t('toast.saveFailed', { message: e instanceof Error ? e.message : String(e) }),
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    if (busy) return;
    const undone = undoLast(view.session);
    if (!undone) return;
    setBusy(true);
    try {
      await undoAnswer(db, undone.undone);
      setView({
        session: undone.state,
        question: makeQuestion(currentItem(undone.state)),
        feedback: null,
        ended: false,
      });
      toast(t('toast.undone'), 'info');
    } catch (e) {
      toast(
        t('toast.undoFailed', { message: e instanceof Error ? e.message : String(e) }),
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const proceed = () => setView((v) => ({ ...v, feedback: null }));

  // `view.question` is always the one still to be answered (built ahead while feedback is showing),
  // so it is rebuilt in the new style either way; the feedback on screen keeps its own question.
  const changeMode = (next: QuestionMode) => {
    setMode(next);
    setView((v) => ({ ...v, question: makeQuestion(currentItem(v.session), next) }));
  };

  useWindowKeydown((e) => {
    if (finished) return;
    if (e.key === 'Escape' && styleOpen) {
      e.preventDefault();
      setStyleOpen(false);
      styleButton.current?.focus();
    } else if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'z'
    ) {
      if (isTextEntry(e.target) && e.target.value !== '') return;
      e.preventDefault();
      void handleUndo();
    } else if (view.feedback && !e.ctrlKey && !e.metaKey && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      proceed();
    }
  });

  if (finished) {
    return (
      <Summary
        session={view.session}
        title={title}
        now={now()}
        onExit={onExit}
        exitLabel={exitLabel}
        onRestart={onRestart}
        onUndo={
          view.session.answers.length > 0 && !view.ended ? () => void handleUndo() : undefined
        }
      />
    );
  }

  const total = view.session.queue.length;
  const done = view.session.index;
  return (
    <div className="mx-auto max-w-2xl">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2 md:mb-4">
        <div>
          <h1 className="text-base font-semibold md:text-lg">{title}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="study-progress">
            {t('header.progress', {
              done,
              total,
              remaining: remaining(view.session),
              dueCount: queue.dueCount,
              newCount: queue.newCount,
            })}
          </p>
        </div>
        <div className="flex gap-2">
          {gemsOn && !view.feedback && view.question && maxHints(view.question) > 0 && (
            <Button
              size="sm"
              onClick={() => void takeHint()}
              disabled={busy || hintsLeft === 0 || hintLevel >= maxHints(view.question)}
              title={hintsLeft === 0 ? t('hint.none') : undefined}
              data-testid="hint-button"
            >
              <span aria-hidden="true">💡 </span>
              {t('hint.button', { count: hintsLeft })}
            </Button>
          )}
          <Button
            ref={styleButton}
            size="sm"
            aria-expanded={styleOpen}
            aria-controls="question-style-panel"
            onClick={() => setStyleOpen((o) => !o)}
          >
            <span aria-hidden="true">⚙ </span>
            {t('header.style')}
          </Button>
          <Button
            size="sm"
            onClick={() => void handleUndo()}
            disabled={busy || view.session.answers.length === 0}
            title="Ctrl/Cmd+Z"
          >
            {t('header.undo')}
          </Button>
          <Button size="sm" onClick={() => setView((v) => ({ ...v, ended: true }))}>
            {t('header.endSession')}
          </Button>
        </div>
      </header>
      {styleOpen && (
        <div
          id="question-style-panel"
          className="mb-4 rounded-lg border border-slate-300 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"
        >
          <SelectField
            label={t('style.label')}
            value={mode}
            hint={t('style.hint')}
            onChange={(e) => changeMode(e.target.value as QuestionMode)}
          >
            {QUESTION_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {t(`style.modes.${m.value}`)}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={t('header.progressBar')}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mb-4 h-1.5 overflow-hidden rounded bg-slate-200 dark:bg-slate-800"
      >
        <div
          className="h-full bg-indigo-500 transition-all"
          style={{ width: `${(done / Math.max(1, total)) * 100}%` }}
        />
      </div>

      {view.feedback ? (
        <FeedbackPanel
          feedback={view.feedback}
          now={now()}
          onContinue={proceed}
          showGems={gemsOn}
        />
      ) : (
        item &&
        view.question && (
          <QuestionPanel
            key={questionKey}
            question={view.question}
            item={item}
            scheduler={scheduler}
            now={now}
            disabled={busy}
            onAnswer={(r) => void handleAnswer(r)}
            hints={hintLevel}
          />
        )
      )}
    </div>
  );
}

function FeedbackPanel({
  feedback,
  now,
  onContinue,
  showGems,
}: {
  feedback: Feedback;
  now: number;
  onContinue: () => void;
  showGems: boolean;
}) {
  const { t } = useTranslation('study');
  const { verdict, question, result } = feedback;
  const continueButton = useRef<HTMLButtonElement>(null);
  // Moves focus onto the result so screen readers announce it; Enter/Space still work from anywhere.
  useEffect(() => continueButton.current?.focus(), []);
  // Order and match answers can be mostly right: that is rated Hard rather than Again.
  const partly = !verdict.correct && verdict.rating === 2;
  const tone = verdict.correct
    ? 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100'
    : partly
      ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100'
      : 'border-red-400 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100';
  const heading = verdict.correct
    ? verdict.exact === false
      ? t('feedback.correctTypo')
      : t('feedback.correct')
    : partly
      ? t('feedback.partly')
      : t('feedback.incorrect');
  return (
    <div data-testid="feedback" className="space-y-4">
      <div role="status" className={`rounded-lg border p-3 ${tone}`}>
        <p className="font-semibold">
          <span aria-hidden="true">{verdict.correct ? '✓ ' : '✗ '}</span>
          {heading}
          {showGems && feedback.gems > 0 && (
            <span
              className="ml-2 inline-flex items-center gap-1 rounded-full bg-white/70 px-2 text-sm dark:bg-black/30"
              data-testid="gem-earned"
            >
              <GemIcon size={14} />
              {t('feedback.gemEarned', { count: feedback.gems })}
            </span>
          )}
        </p>
        {question.kind === 'typing' && (
          <ul className="mt-1 space-y-0.5 text-sm">
            {question.answers.map((expected, i) => {
              const typed = result.kind === 'typing' ? result.typed[i] : undefined;
              const key = verdict.perBlank?.[i]?.correct
                ? 'feedback.youTyped'
                : typed
                  ? 'feedback.expectedTyped'
                  : 'feedback.expected';
              return (
                <li key={i}>
                  {question.answers.length > 1 && (
                    <span>{t('feedback.blankPrefix', { number: i + 1 })}</span>
                  )}
                  <Trans
                    t={t}
                    i18nKey={key}
                    values={{ expected, typed }}
                    components={{ strong: <strong /> }}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {question.kind === 'multiple_choice' && !verdict.correct && (
          <p className="mt-1 text-sm">
            <Trans
              t={t}
              i18nKey="feedback.correctAnswer"
              values={{ answer: question.options[question.correctIndex] }}
              components={{ strong: <strong /> }}
            />
          </p>
        )}
        {question.kind === 'true_false' && !verdict.correct && (
          <p className="mt-1 text-sm">
            <Trans
              t={t}
              i18nKey={question.answer ? 'feedback.statementTrue' : 'feedback.statementFalse'}
              components={{ strong: <strong /> }}
            />
          </p>
        )}
        {question.kind === 'multi_select' && !verdict.correct && result.kind === 'multi_select' && (
          <p className="mt-1 text-sm">
            {result.chosen.length === 0
              ? t('feedback.selectedNothing')
              : t('feedback.selectedSome', {
                  chosen: result.chosen.length,
                  total: question.options.length,
                })}
          </p>
        )}
        {verdict.score && (
          <p className="mt-1 text-sm">
            {t(question.kind === 'order_items' ? 'feedback.scoreOrder' : 'feedback.scoreMatch', {
              right: verdict.score.right,
              total: verdict.score.total,
            })}
          </p>
        )}
      </div>
      <div className="rounded-lg bg-white p-4 dark:bg-slate-900">
        <Markdown md={question.reveal} />
      </div>
      <div className={`flex items-center justify-between gap-2 ${actionBar}`}>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t('feedback.nextReview', {
            interval: formatInterval(Math.max(0, feedback.nextDue - now)),
          })}
        </p>
        <Button ref={continueButton} variant="primary" onClick={onContinue}>
          {t('feedback.continue')} <span className={keyHint}>(Enter)</span>
        </Button>
      </div>
    </div>
  );
}

function Summary({
  session,
  title,
  now,
  onExit,
  exitLabel,
  onRestart,
  onUndo,
}: {
  session: SessionState;
  title: string;
  now: number;
  onExit: () => void;
  exitLabel: string | undefined;
  onRestart: (() => void) | undefined;
  onUndo: (() => void) | undefined;
}) {
  const { t } = useTranslation('study');
  const s = summarise(session);
  const answered = s.answered > 0;
  // New review history now exists; automatic backups listen for this.
  useEffect(() => {
    if (answered) notifyStudySessionEnded();
  }, [answered]);
  return (
    <div className="mx-auto max-w-xl text-center" data-testid="session-summary">
      <h1 className="mb-1 text-2xl font-semibold">
        {s.answered === 0 ? t('summary.ended') : t('summary.complete')}
      </h1>
      <p className="mb-6 text-slate-600 dark:text-slate-400">{title}</p>
      <dl className="mb-6 grid grid-cols-3 gap-3">
        <Stat label={t('summary.answered')} value={String(s.answered)} />
        <Stat
          label={t('summary.accuracy')}
          value={s.accuracy === null ? '–' : `${Math.round(s.accuracy * 100)}%`}
        />
        <Stat label={t('summary.cards')} value={String(s.uniqueCards)} />
      </dl>
      <p className="mb-6 text-sm">
        {s.nextDue === null
          ? t('summary.nothingReviewed')
          : s.nextDue <= now
            ? t('summary.alreadyDue')
            : t('summary.nextReview', {
                date: formatDateTime(s.nextDue),
                interval: formatInterval(s.nextDue - now),
              })}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={onExit}>
          {exitLabel ?? t('page.backToDecks')}
        </Button>
        {onRestart && <Button onClick={onRestart}>{t('summary.studyMore')}</Button>}
        {onUndo && <Button onClick={onUndo}>{t('summary.undoLast')}</Button>}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-3 dark:bg-slate-900">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-2xl font-semibold">{value}</dd>
    </div>
  );
}
