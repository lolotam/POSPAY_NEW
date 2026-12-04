import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from '@ui-sdk/react/accordion'
import { Reveal } from '@/components/landing/motion/Reveal'

export interface FaqItem {
  question: string
  answer: string
}

/**
 * The questions of a page, as an accordion.
 *
 * One accordion for the whole site: the home band, the pricing page and the
 * pages of the business types all open these panels.
 */
export function FaqList({ items }: { items: FaqItem[] }) {
  return (
    <Reveal>
      <Accordion>
        {items.map((item) => (
          <AccordionItem key={item.question} value={item.question}>
            <AccordionHeader>
              <AccordionTrigger>{item.question}</AccordionTrigger>
            </AccordionHeader>
            <AccordionPanel>{item.answer}</AccordionPanel>
          </AccordionItem>
        ))}
      </Accordion>
    </Reveal>
  )
}

export default FaqList
