import { type FormEvent, useCallback, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  PageHeader, Card, CardHeader, CardBody, Button, Select, Spinner, Problem, Badge, CodeBadge, CodeLabel, CodeSelect, Checkbox, Textarea,
} from '@revelation-srs/ui';
import { useAuth } from '../auth/AuthContext.js';
import { useApiData } from '../hooks/useApiData.js';
import { getMyAdjustmentCase, deleteMyEvidence, respondToOffer, requestReview, type AdjustmentOffer } from '../api/adjustmentCases.js';
import { uploadEvidence, downloadEvidence, ApiError } from '../api/wellbeingModule.js';

export function AdjustmentCaseDetailPage() {
  const { t } = useTranslation();
  const { caseId } = useParams<{ caseId: string }>();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice;
  const [refreshKey, setRefreshKey] = useState(0);

  const fetchCase = useCallback(
    () => caseId ? getMyAdjustmentCase(caseId) : Promise.reject(new Error('')),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey is an intentional cache-buster after evidence upload/delete
    [caseId, refreshKey],
  );
  const { data: c, loading, error } = useApiData(caseId ? fetchCase : null);

  if (loading) return <div className="flex justify-center py-16"><Spinner size="lg" label={t('status.loading')} /></div>;
  if (error || !c) return <Problem title={t('status.error')} detail={error ?? 'Request not found'} />;

  const isOpen = !['approved', 'rejected', 'closed'].includes(c.statusCode);

  return (
    <div>
      <PageHeader
        title="Your adjustment request"
        description={<CodeLabel entity="wellbeing.adjustment_case" field="adjustment_type_code" code={c.adjustmentTypeCode} show="description" />}
        actions={<CodeBadge entity="wellbeing.adjustment_case" field="status_code" code={c.statusCode} />}
      />

      {notice && <p className="mb-4 text-sm text-success-700">{notice}</p>}

      <div className="space-y-6">
        <Card>
          <CardHeader title="Status" />
          <CardBody>
            <p className="text-sm text-neutral-700">
              {isOpen
                ? 'Your request is being reviewed. You can add supporting evidence below while it is open.'
                : c.statusCode === 'approved'
                  ? 'Your request has been approved. See your adjustments list for the confirmed details.'
                  : 'Your request has been closed.'}
            </p>
            {c.rationale && (
              <div className="mt-4">
                <p className="text-xs font-medium text-neutral-500">What you told us</p>
                <p className="mt-0.5 text-sm text-neutral-900 whitespace-pre-line">{c.rationale}</p>
              </div>
            )}
            {c.recommendedAdjustment && (
              <div className="mt-4">
                <p className="text-xs font-medium text-neutral-500">Recommended adjustment</p>
                <p className="mt-0.5 text-sm text-neutral-900">{c.recommendedAdjustment}</p>
              </div>
            )}
          </CardBody>
        </Card>

        {c.statusCode === 'approved' && c.offer && (
          <OfferSection caseId={c.id} offer={c.offer} onChanged={() => setRefreshKey((k) => k + 1)} />
        )}

        {(c.statusCode === 'approved' || c.statusCode === 'rejected') && (
          <ReviewRequestSection caseId={c.id} onChanged={() => setRefreshKey((k) => k + 1)} />
        )}

        <EvidenceSection caseId={c.id} isOpen={isOpen} evidence={c.evidence} onChanged={() => setRefreshKey((k) => k + 1)} />
      </div>
    </div>
  );
}

function EvidenceSection({
  caseId, isOpen, evidence, onChanged,
}: {
  caseId: string;
  isOpen: boolean;
  evidence: Array<{ id: string; evidenceTypeCode: string; uploadedAt: string; documentStatusCode: 'pending-scan' | 'clean' | 'infected' | null }>;
  onChanged: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [evidenceTypeCode, setEvidenceTypeCode] = useState('medical-letter');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setUploading(true); setError('');
    try {
      await uploadEvidence(caseId, file, evidenceTypeCode);
      setFile(null);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to upload evidence');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(evidenceId: string, hint: string) {
    setError('');
    try {
      const blob = await downloadEvidence(caseId, evidenceId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = hint;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to download evidence');
    }
  }

  async function handleRemove(evidenceId: string) {
    setError('');
    try {
      await deleteMyEvidence(caseId, evidenceId);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to remove evidence');
    }
  }

  return (
    <Card>
      <CardHeader title="Supporting evidence" description="A DSA medical letter, assessor report, or DSA award letter." />
      <CardBody>
        {error && <p className="mb-3 text-sm text-danger-600" role="alert">{error}</p>}

        {evidence.length === 0 ? (
          <p className="text-sm text-neutral-600">No evidence uploaded yet.</p>
        ) : (
          <ul className="mb-4 divide-y divide-neutral-100">
            {evidence.map((e) => (
              <li key={e.id} className="flex items-center justify-between py-2 text-sm">
                <CodeLabel entity="wellbeing.adjustment_case_evidence" field="evidence_type_code" code={e.evidenceTypeCode} />
                <div className="flex gap-3">
                  {e.documentStatusCode === 'clean' ? (
                    <button type="button" onClick={() => void handleDownload(e.id, e.evidenceTypeCode)} className="text-primary-600 hover:underline">
                      Download<span className="sr-only"> <CodeLabel entity="wellbeing.adjustment_case_evidence" field="evidence_type_code" code={e.evidenceTypeCode} /></span>
                    </button>
                  ) : e.documentStatusCode && (
                    <span className="text-neutral-700"><CodeLabel entity="documents.document" field="status_code" code={e.documentStatusCode} /></span>
                  )}
                  {isOpen && (
                    <button type="button" onClick={() => void handleRemove(e.id)} className="text-danger-600 hover:underline">
                      Remove<span className="sr-only"> <CodeLabel entity="wellbeing.adjustment_case_evidence" field="evidence_type_code" code={e.evidenceTypeCode} /></span>
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {isOpen ? (
          <form onSubmit={(e) => void handleUpload(e)} className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor="portal-evidence-type" className="block text-sm font-medium text-neutral-700">Type</label>
              <CodeSelect entity="wellbeing.adjustment_case_evidence" field="evidence_type_code" id="portal-evidence-type" value={evidenceTypeCode} onChange={(v) => setEvidenceTypeCode(v)} className="w-auto" />
            </div>
            <div className="space-y-1">
              <label htmlFor="portal-evidence-file" className="block text-sm font-medium text-neutral-700">File</label>
              <input
                id="portal-evidence-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block text-sm text-neutral-700 file:mr-3 file:rounded-md file:border-0 file:bg-primary-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-700 hover:file:bg-primary-100"
              />
            </div>
            <Button type="submit" disabled={uploading || !file}>{uploading ? 'Uploading…' : 'Upload'}</Button>
          </form>
        ) : (
          <p className="text-xs text-neutral-500">This request is closed, so no further evidence can be added.</p>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * BL-241 (SME-43): the student accepts or declines the adjustment offered.
 * One that changes how they are assessed is put in place only once they
 * accept; any other is in place already and is taken as accepted unless
 * they decline it by the date shown.
 */
function OfferSection({ caseId, offer, onChanged }: { caseId: string; offer: AdjustmentOffer; onChanged: () => void }) {
  const [shareAgreed, setShareAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function answer(response: 'accept' | 'decline') {
    setBusy(true); setError('');
    try {
      await respondToOffer(caseId, response === 'accept' ? { response, shareAgreed } : { response });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Your answer was not saved. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const answered = {
    accepted: 'You accepted this adjustment.',
    declined: 'You declined this adjustment.',
    'deemed-accepted': 'You did not decline this adjustment in time, so it has been taken as accepted. You can ask for a review below.',
    superseded: 'This offer has been replaced.',
  } as const;

  return (
    <Card>
      <CardHeader title="Your answer" />
      <CardBody>
        {offer.responseCode ? (
          <p className="text-sm text-neutral-700" role="status">{answered[offer.responseCode]}</p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-neutral-700">
              {offer.assessmentAffecting
                ? 'This adjustment changes how you are assessed, so it is put in place only once you accept it.'
                : `This adjustment is already in place. It will be taken as accepted unless you decline it by ${offer.respondBy ?? 'the date shown'}.`}
            </p>
            {error && <p className="text-sm text-danger-600" role="alert">{error}</p>}
            <div className="flex items-start gap-2">
              <Checkbox id="offer-share" className="mt-1" checked={shareAgreed} onChange={(e) => setShareAgreed(e.target.checked)} />
              <label htmlFor="offer-share" className="text-sm text-neutral-700">
                I agree that the type and scope of this adjustment are shared with the teams who put it in place, such as exams and my department. The reasons for it are not shared.
              </label>
            </div>
            <div className="flex gap-3">
              <Button onClick={() => void answer('accept')} disabled={busy || !shareAgreed}>Accept</Button>
              <Button variant="secondary" onClick={() => void answer('decline')} disabled={busy}>Decline</Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** BL-241 (pre-review F8): the student asks for their adjustment to be reviewed. */
function ReviewRequestSection({ caseId, onChanged }: { caseId: string; onChanged: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true); setError('');
    try {
      await requestReview(caseId, reason.trim());
      setReason('');
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Your request was not sent. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Ask for a review" description="If your needs have changed, or the adjustment is not working for you. Any adjustment in place stays while it is reviewed." />
      <CardBody>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          {error && <p className="text-sm text-danger-600" role="alert">{error}</p>}
          <label htmlFor="review-reason" className="block text-sm font-medium text-neutral-700">What would you like reviewed?</label>
          <Textarea id="review-reason" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button type="submit" disabled={busy || !reason.trim()}>Ask for a review</Button>
        </form>
      </CardBody>
    </Card>
  );
}
