export function AccessibilityStatementPage() {
  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-semibold text-neutral-900 mb-6">Accessibility Statement</h1>

      <p className="text-sm text-neutral-500 mb-6">
        Last reviewed: 13 December 2026. Next review due: December 2027.
      </p>

      <section className="mb-6">
        <h2 className="text-lg font-medium text-neutral-900 mb-2">Conformance status</h2>
        <p className="text-sm text-neutral-700">
          Revelation SRS Administration is designed to conform to{' '}
          <abbr title="Web Content Accessibility Guidelines">WCAG</abbr> 2.2 Level AA.
          We believe this application substantially conforms to WCAG 2.2 AA on the basis of
          automated testing, manual code-level review and a hand check of the six
          criteria new in WCAG 2.2 (see "Assessment approach" below), with the known
          limitations listed below. This conformance basis has not been verified by
          an independent human auditor or by testing with people who use assistive
          technology.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-lg font-medium text-neutral-900 mb-2">Technical information</h2>
        <p className="text-sm text-neutral-700 mb-2">
          Revelation SRS is committed to making this administration application accessible.
          This application relies on the following technologies for conformance:
        </p>
        <ul className="list-disc list-inside text-sm text-neutral-700 space-y-1">
          <li>HTML</li>
          <li>WAI-ARIA</li>
          <li>CSS</li>
          <li>JavaScript (React 18)</li>
        </ul>
      </section>

      <section className="mb-6">
        <h2 className="text-lg font-medium text-neutral-900 mb-2">Known limitations</h2>

        <div className="border border-warning-200 bg-warning-50 rounded p-4 mb-4">
          <h3 className="text-sm font-medium text-warning-900 mb-1">
            Mobile navigation overflow (R-A11Y-001) — Accepted exception
          </h3>
          <p className="text-sm text-warning-800">
            The left-hand navigation sidebar does not collapse to a mobile-friendly menu on
            narrow viewports. Revelation SRS Administration is a desktop-first application
            intended for use by registry staff, regulatory officers, and administrators on
            workstation-class screens. Mobile access is not a primary use case for this
            application. This limitation is formally accepted as a documented exception.
            Planned remediation: post-v1.0.0 release if institutional mobile use cases are
            confirmed.
          </p>
        </div>

        <div className="border border-warning-200 bg-warning-50 rounded p-4 mb-4">
          <h3 className="text-sm font-medium text-warning-900 mb-1">
            No assistive-technology user testing (R-A11Y-002) — Open gap
          </h3>
          <p className="text-sm text-warning-800">
            This application has not been tested by people who use screen readers,
            switch devices, or other assistive technology, and has not undergone
            testing with a real screen reader (e.g. NVDA, JAWS, VoiceOver, TalkBack).
            Conformance is currently based on automated tooling and manual review
            against the WCAG success criteria, not on observed real-world use. This is
            a genuine gap, not an accepted design trade-off, and remediation (either an
            independent audit or structured assistive-technology user testing) is
            intended but not yet scheduled.
          </p>
        </div>

        <div className="border border-warning-200 bg-warning-50 rounded p-4">
          <h3 className="text-sm font-medium text-warning-900 mb-1">
            No independent accessibility audit (R-A11Y-003) — Open gap
          </h3>
          <p className="text-sm text-warning-800">
            This statement reflects self-assessment by the development team, not a
            review by an independent accessibility specialist or auditor. The sign-in pages are provided by the institution's identity provider;
            their accessibility is checked here only as configured for this service,
            and an institution that signs in through its own identity provider is
            responsible for that provider's pages.
          </p>
        </div>
      </section>

      <section className="mb-6">
        <h2 className="text-lg font-medium text-neutral-900 mb-2">Assessment approach</h2>
        <p className="text-sm text-neutral-700 mb-2">
          Accessibility was assessed using:
        </p>
        <ul className="list-disc list-inside text-sm text-neutral-700 space-y-1">
          <li>Automated axe-core scans (the WCAG 2.0, 2.1 and 2.2 A and AA rule sets, including target size) via Playwright on all 42 authenticated routes plus the sign-in, forbidden, and this accessibility statement page</li>
          <li>Automated keyboard-operability tests covering sign-in, primary navigation, modal dialogs, tab panels, and inline confirm actions (Tab, Enter, Escape, arrow keys)</li>
          <li>A hand check on 13 December 2026 of the six criteria new in WCAG 2.2 (Focus Not Obscured, Dragging Movements, Target Size, Consistent Help, Redundant Entry, Accessible Authentication), by keyboard at desktop, phone and 400% zoom widths, recorded as an AI-assisted review awaiting confirmation by a human auditor</li>
          <li>Manual code-level review of heading structure, form label association, ARIA roles, and focus-visible styling, using semantic HTML and Radix UI accessible primitives (dialogs, tabs) as the underlying implementation</li>
        </ul>
        <p className="text-sm text-neutral-700 mt-2">
          The colour tokens used for status text, placeholders, buttons and
          form-control borders are checked by an automated test against the WCAG
          AA thresholds (4.5:1 for text, 3:1 for control boundaries). Beyond that
          and the automated axe-core scans, a manual contrast review of every screen
          has not been carried out.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-lg font-medium text-neutral-900 mb-2">Feedback and contact</h2>
        <p className="text-sm text-neutral-700">
          If you encounter an accessibility barrier in this application, please report it to
          your institution's system administrator or to{' '}
          <a
            href="mailto:accessibility@revelation-srs.org"
            className="text-primary-600 hover:text-primary-800 underline"
          >
            accessibility@revelation-srs.org
          </a>
          . We aim to acknowledge accessibility reports within 5 working days.
        </p>
      </section>

      <section>
        <h2 className="text-lg font-medium text-neutral-900 mb-2">Enforcement</h2>
        <p className="text-sm text-neutral-700">
          If you are not satisfied with our response, contact the{' '}
          <a
            href="https://www.equalityhumanrights.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary-600 hover:text-primary-800 underline"
          >
            Equality and Human Rights Commission
          </a>{' '}
          (EHRC) in Great Britain, or the{' '}
          <a
            href="https://www.equalityni.org/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary-600 hover:text-primary-800 underline"
          >
            Equality Commission for Northern Ireland
          </a>{' '}
          (ECNI).
        </p>
      </section>
    </main>
  );
}
