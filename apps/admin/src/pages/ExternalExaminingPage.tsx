import { useCallback, useEffect, useState } from 'react';
import { Card, CardBody, CardHeader, CodeLabel, LabelledField, PageHeader, Select } from '@revelation-srs/ui';

import { ApiError } from '../api/client.js';
import { type ExamBoard, type ExternalSignoff, type ExternalView, getExternalView, listExamBoards, listExternalSignoffs } from '../api/examBoards.js';
import { ExternalViewTable, QueryLog, SignoffForm, SignoffHistory } from '../components/ExternalExaminingPanel.js';
import { Spinner } from '../components/Spinner.js';

/**
 * BL-266, BL-267, BL-556: the external examiner's own screen. Only the boards
 * of a current appointment are listed; the pack is the external view
 * (student numbers, EC and misconduct as indicators); the examiner signs off
 * as themselves and raises queries.
 */
export function ExternalExaminingPage() {
  const [boards, setBoards] = useState<ExamBoard[] | null>(null);
  const [boardId, setBoardId] = useState('');
  const [view, setView] = useState<ExternalView | null>(null);
  const [signoffs, setSignoffs] = useState<ExternalSignoff[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void listExamBoards().then((b) => { setBoards(b); if (b[0]) setBoardId(b[0].examBoardId); })
      .catch((err: unknown) => { setBoards([]); setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Your boards could not be loaded.'); });
  }, []);

  const load = useCallback(async () => {
    if (!boardId) return;
    setError(''); setView(null);
    try {
      const [v, s] = await Promise.all([
        getExternalView(boardId).catch((err: unknown) => { if (err instanceof ApiError && err.status === 404) return null; throw err; }),
        listExternalSignoffs(boardId),
      ]);
      setView(v); setSignoffs(s);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'The board could not be loaded.');
    }
  }, [boardId]);
  useEffect(() => { void load(); }, [load]);

  if (boards === null) return <div className="flex justify-center py-16"><Spinner /></div>;
  const board = boards.find((b) => b.examBoardId === boardId);

  return (
    <div className="space-y-6">
      <PageHeader title="External examining" description="The boards you are appointed to examine." />
      {error && <p role="alert" className="text-sm text-danger-600">{error}</p>}
      {boards.length === 0 ? (
        <p className="text-sm text-neutral-600">You hold no current appointment. The institution appoints you to the boards you examine.</p>
      ) : (
        <>
          <LabelledField label="Board" htmlFor="ee-board">
            <Select id="ee-board" value={boardId} onChange={(e) => { setMessage(''); setBoardId(e.target.value); }}>
              {boards.map((b) => <option key={b.examBoardId} value={b.examBoardId}>{b.academicYear} {b.periodCode ?? ''} ({b.boardTypeCode})</option>)}
            </Select>
          </LabelledField>
          {board && (
            <p className="text-sm text-neutral-700">
              <CodeLabel entity="exam_board" field="board_type_code" code={board.boardTypeCode} /> board, {board.academicYear}{board.meetingDate ? `, meeting ${board.meetingDate}` : ''}{board.ratifiedAt ? ' — ratified' : ''}
            </p>
          )}
          <Card>
            <CardHeader title="Candidates" description={view?.showNames ? 'Shown with names, as your institution chose.' : 'Shown by student number.'} />
            <CardBody>{view ? <ExternalViewTable view={view} /> : <p className="text-sm text-neutral-600">No pack has been made for this board yet.</p>}</CardBody>
          </Card>
          <Card>
            <CardHeader title="Your sign-off" description="Sign off, sign off with qualifications, or withhold it. Only a sign-off without qualification lets the board ratify." />
            <CardBody>
              {message && <p role="status" className="mb-3 text-sm text-success-700">{message}</p>}
              <SignoffHistory signoffs={signoffs} />
              {!board?.ratifiedAt && <div className="mt-4"><SignoffForm boardId={boardId} onRecorded={(m) => { setMessage(m); void load(); }} /></div>}
            </CardBody>
          </Card>
          <QueryLog key={boardId} boardId={boardId} canRaise canRespond={false} />
        </>
      )}
    </div>
  );
}
