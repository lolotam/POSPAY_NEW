import { Check, Minus, Users } from 'lucide-react'
import type { AccessPreviewLabels } from '@/components/landing/i18n/types'

/**
 * Who opens which module.
 *
 * The rows are the modules and the columns are the roles, and the cells
 * follow the roles of the product: the owner opens everything, the manager
 * opens the stock, the books and the reports, and the cashier opens the till.
 */
const ACCESS: boolean[][] = [
  [true, true, true],
  [true, true, false],
  [true, true, false],
  [true, true, false],
  [true, true, false],
]

/**
 * The access of a company: the module matrix, the activity log and the staff.
 */
export function AccessPreview({ labels }: { labels: AccessPreviewLabels }) {
  return (
    <div className="lp-access">
      <section className="lp-access__block">
        <h3 className="lp-preview__title">{labels.matrixTitle}</h3>

        <table className="lp-access__matrix">
          <thead>
            <tr>
              <th scope="col">
                <span className="lp-sr-only">{labels.matrixTitle}</span>
              </th>
              {labels.roles.map((role) => (
                <th key={role} scope="col">
                  {role}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {labels.modules.map((module, row) => (
              <tr key={module}>
                <th scope="row">{module}</th>

                {labels.roles.map((role, column) => {
                  const allowed = ACCESS[row]?.[column] === true

                  return (
                    <td key={role}>
                      <span className="lp-access__mark" data-allowed={allowed ? 'true' : 'false'}>
                        {allowed ? (
                          <Check size={16} aria-hidden="true" />
                        ) : (
                          <Minus size={16} aria-hidden="true" />
                        )}
                        <span className="lp-sr-only">
                          {allowed ? labels.allowedLabel : labels.blockedLabel}
                        </span>
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="lp-access__row">
        <section className="lp-access__block">
          <h3 className="lp-preview__title">{labels.activityTitle}</h3>

          <ul className="lp-access__list">
            {labels.activityItems.map((item) => (
              <li key={item} className="lp-access__item">
                <span className="lp-access__dot" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-access__block">
          <h3 className="lp-preview__title">{labels.usersTitle}</h3>

          <ul className="lp-access__list">
            {labels.userRoles.map((role) => (
              <li key={role} className="lp-access__item">
                <Users size={14} aria-hidden="true" />
                <span>{role}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

export default AccessPreview
