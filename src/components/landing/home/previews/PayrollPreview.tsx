import type { PayrollPreviewLabels } from '@/components/landing/i18n/types'

/**
 * The payroll run the screen shows.
 *
 * The numbers are a sample of one run of one company, and the screen says so.
 */
const RUN = {
  number: 'PR-2026-12',
  employees: 12,
  gross: '18,420.500',
  net: '16,905.250',
}

/** The slips of the run, one for every member of staff on the screen. */
const SLIPS = [
  { basic: '380.000', allowance: '60.000', deduction: '18.500', net: '421.500' },
  { basic: '420.000', allowance: '45.000', deduction: '12.000', net: '453.000' },
  { basic: '395.000', allowance: '70.000', deduction: '21.500', net: '443.500' },
]

/**
 * The payroll run of a company.
 *
 * A run gathers the month of every employee into one pay slip, and the run
 * itself writes into the accounts of the company like any other entry.
 */
export function PayrollPreview({ labels }: { labels: PayrollPreviewLabels }) {
  return (
    <div className="lp-payroll">
      <div className="lp-payroll__head">
        <div className="lp-payroll__head-text">
          <p className="lp-payroll__title">{labels.title}</p>
          <p className="lp-payroll__run">
            {labels.runLabel}: <bdi dir="ltr">{RUN.number}</bdi>
          </p>
        </div>

        <span className="lp-payroll__status">{labels.statusCompleted}</span>
      </div>

      <dl className="lp-payroll__metrics">
        <div className="lp-payroll__metric">
          <dt>{labels.periodLabel}</dt>
          <dd>{labels.period}</dd>
        </div>

        <div className="lp-payroll__metric">
          <dt>{labels.employeesLabel}</dt>
          <dd>{RUN.employees}</dd>
        </div>

        <div className="lp-payroll__metric">
          <dt>{labels.grossLabel}</dt>
          <dd>
            <bdi dir="ltr">{RUN.gross} KWD</bdi>
          </dd>
        </div>

        <div className="lp-payroll__metric">
          <dt>{labels.netLabel}</dt>
          <dd>
            <bdi dir="ltr">{RUN.net} KWD</bdi>
          </dd>
        </div>
      </dl>

      <p className="lp-preview__title">{labels.slipsTitle}</p>

      <ul className="lp-payroll__slips">
        {SLIPS.map((slip, index) => (
          <li key={slip.basic} className="lp-slip">
            <div className="lp-slip__head">
              <span className="lp-slip__role">{labels.roles[index]}</span>
              <span className="lp-slip__net">
                <bdi dir="ltr">{slip.net} KWD</bdi>
              </span>
            </div>

            <dl className="lp-slip__rows">
              <div className="lp-slip__row">
                <dt>{labels.basicLabel}</dt>
                <dd>
                  <bdi dir="ltr">{slip.basic}</bdi>
                </dd>
              </div>

              <div className="lp-slip__row">
                <dt>{labels.allowanceLabel}</dt>
                <dd>
                  <bdi dir="ltr">{slip.allowance}</bdi>
                </dd>
              </div>

              <div className="lp-slip__row">
                <dt>{labels.deductionLabel}</dt>
                <dd>
                  <bdi dir="ltr">{slip.deduction}</bdi>
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default PayrollPreview
