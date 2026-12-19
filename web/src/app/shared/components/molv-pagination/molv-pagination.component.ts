import { AfterViewInit, Component, DestroyRef, ElementRef, ViewChild, computed, effect, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'molv-pagination',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './molv-pagination.component.html',
  styleUrls: ['./molv-pagination.component.css']
})
export class MolvPaginationComponent implements AfterViewInit {
  totalTabs = input<number>(0);
  currentPage = input<number>(1);
  perPage = input<number>(10);
  actionsVisible = input(false);
  @ViewChild('controls') private controls?: ElementRef<HTMLElement>;

  pageChange = output<{ page: number; perPage: number }>();

  readonly maxVisiblePages = 5;
  private readonly slots = signal(1);

  totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalTabs() / this.perPage()))
  );

  pages = computed(() => {
    const total = this.totalPages();
    const current = this.currentPage();

    const limit = Math.min(this.maxVisiblePages, this.slots());

    let start = Math.max(1, current - Math.floor((limit - 1) / 2));
    const end = Math.min(total, start + limit - 1);

    if (end - start + 1 < limit) {
      start = Math.max(1, end - limit + 1);
    }

    return Array.from(
      { length: end - start + 1 },
      (_, i) => start + i
    );
  });

  // Keep the current page and its neighbours before adding shortcuts to either end.
  readonly showEdges = computed(() => {
    const pages = this.pages();
    const first = pages[0];
    const last = pages[pages.length - 1];
    const total = this.totalPages();
    const before = Math.min(2, first - 1);
    const after = Math.min(2, total - last);
    return pages.length + before + after <= this.slots();
  });

  constructor(private destroyRef: DestroyRef) {
    effect(() => {
      if (this.totalTabs() === 0) return;

      const current = this.currentPage();
      const total = this.totalPages();

      if (current > total) {
        this.emitChange(total, this.perPage());
      }
    });
  }

  ngAfterViewInit(): void {
    const controls = this.controls?.nativeElement;
    if (!controls) return;

    const main = controls.querySelector<HTMLElement>('.pagination-main')!;
    const actions = controls.querySelector<HTMLElement>('.pagination-actions')!;
    const root = document.documentElement;

    const updateLayout = () => {
      const style = getComputedStyle(controls);
      const bottom = parseFloat(style.bottom) || 0;
      root.style.setProperty('--library-pagination-clearance',
        `${Math.ceil(controls.getBoundingClientRect().height + bottom + 12)}px`);

      const button = main.querySelector('.pagination-pages button');
      if (!button || main.hidden) return;

      // Measure the viewport and the controls that always stay in the row.
      // Using the current row width would prevent hidden numbers from returning.
      const gap = parseFloat(getComputedStyle(main).columnGap);
      const fixed = Array.from(main.children)
        .filter(el => !el.classList.contains('pagination-pages'))
        .reduce((width, el) => width + el.getBoundingClientRect().width + gap, 0);
      const side = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
      // Leave 8px on each side. During closing, reserve the remaining action width.
      const actionWidth = this.actionsVisible() ? actions.scrollWidth : actions.getBoundingClientRect().width;
      const available = root.clientWidth - 2 * (8 + side) - fixed -
        (style.flexDirection === 'row' ? actionWidth : 0);
      const slot = button.getBoundingClientRect().width + gap;
      this.slots.set(Math.max(1, Math.floor((available + gap) / slot)));
    };

    const observer = new ResizeObserver(updateLayout);
    // The panel can keep its size across a resize or a change in the number of digits.
    observer.observe(root);
    observer.observe(controls, { box: 'border-box' });
    observer.observe(main);
    observer.observe(actions);
    updateLayout();
    this.destroyRef.onDestroy(() => {
      observer.disconnect();
      root.style.removeProperty('--library-pagination-clearance');
    });
  }

  goToPage(page: number) {
    const target = Math.min(
      Math.max(1, page),
      this.totalPages()
    );

    this.emitChange(target, this.perPage());
  }

  changePerPage(value: number) {
    const perPage = Number(value);
    this.emitChange(1, perPage);
  }

  private emitChange(page: number, perPage: number) {
    this.pageChange.emit({ page, perPage });
  }
}
