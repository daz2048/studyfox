/** Fired on `window` when a study session that answered something reaches its summary. */
export const STUDY_SESSION_ENDED = 'studyfox:study-session-ended';

/** Features that react to a finished session (automatic backups) listen for this instead of importing the study code. */
export const notifyStudySessionEnded = (): void => {
  window.dispatchEvent(new Event(STUDY_SESSION_ENDED));
};
