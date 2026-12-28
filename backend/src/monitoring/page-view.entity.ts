import { Column, Entity, PrimaryColumn } from 'typeorm';

/** How often a page was opened on a day. Only counts: nothing here says who the visitor was. */
@Entity('page_views')
export class PageView {
  @PrimaryColumn({ type: 'date' })
  day: string;

  @PrimaryColumn({ length: 60 })
  page: string;

  @Column({ type: 'int', default: 0 })
  views: number;

  /** Visits whose loading time was measured, and how many of those showed their main content after 2.5 seconds. */
  @Column({ type: 'int', default: 0 })
  measured: number;

  @Column({ type: 'int', default: 0 })
  slow: number;
}
