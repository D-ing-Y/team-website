import type { Locator, Page } from 'playwright';
import { doubao } from './selectors.js';

export async function readDoubaoAnswer(page: Page, turn: Locator) {
  const marker=await turn.locator(doubao.done).filter({visible:true}).count()>0;
  const text=await turn.locator(doubao.body).filter({visible:true}).evaluateAll(nodes=>nodes
    .filter(el=>!nodes.some(ancestor=>ancestor!==el && ancestor.contains(el)))
    .map(el=>(el as HTMLElement).innerText.trim()).filter(Boolean).join('\n\n'));
  const generating=await page.locator(doubao.stop).filter({visible:true}).first().isVisible();
  return {text,complete:marker && !generating};
}
