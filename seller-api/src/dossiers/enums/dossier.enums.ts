import { registerEnumType } from '@nestjs/graphql'

/** What the dossier is about */
export enum DossierKind {
  /** The robot was stolen (and maybe what was in it) */
  THEFT = 'theft',
  /** Goods were lost or taken out of a robot; the robot itself is still there */
  LOSS = 'loss',
}
registerEnumType(DossierKind, {
  name: 'DossierKind',
  description: 'THEFT: the robot was stolen. LOSS: goods were lost or taken out of the robot.',
})

/** What happened with what was lost: the answer to "wat is ermee gebeurd" */
export enum DossierStatus {
  /** Nothing is known yet, or it is still being looked into */
  OPEN = 'open',
  /** Found again */
  RECOVERED = 'recovered',
  /** Not found: lost for good */
  NOT_RECOVERED = 'not_recovered',
  /** Handled, nothing left to do */
  CLOSED = 'closed',
}
registerEnumType(DossierStatus, {
  name: 'DossierStatus',
  description: 'What happened with what was lost: OPEN, RECOVERED, NOT_RECOVERED or CLOSED',
})

/** The most lines of lost goods in one dossier: a list, not an inventory */
export const MAX_DOSSIER_ITEMS = 30

/** What the history of a dossier says (the website puts it in words, in the language of the reader) */
export type DossierEventKind = 'created' | 'updated' | 'status'
