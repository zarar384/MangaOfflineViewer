import { Injectable } from '@angular/core';
import { ReadingMode } from './interfaces/reader-settings.interface';

/**
 * Centralized scroll math used by the reader.
 */
@Injectable({ providedIn: 'root' })
export class ScrollControllerService {
  /**
   * Scroll to a specific page without animation.
   */
  scrollToPage(
    pageId: number,
    getEl: (id: number) => HTMLElement | undefined,
    container: HTMLElement | null,
    mode: ReadingMode,
    progress = 0
  ): void {
    if (!container) return;
    const target = getEl(pageId);
    if (!target) return;

    const targetRect = target.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();

    if (mode === 'horizontal' || mode === 'dual') {
      const scrollLeft = Math.max(0, targetRect.left - containerRect.left + container.scrollLeft);

      container.scrollLeft = scrollLeft;
    } else if (mode === 'scroll') {
      const scrollTop = Math.max(
        0,
        targetRect.top - containerRect.top
          + container.scrollTop + targetRect.height * progress
      );

      container.scrollTop = scrollTop;
    } else {
      const newTop = target.offsetTop + target.offsetHeight * progress;
      container.scrollTop = newTop;
    }
  }

  /** Returns true when image overlaps the visible area. */
  isInViewport(img: HTMLImageElement, container: HTMLElement | null): boolean {
    const cRect = container?.getBoundingClientRect();
    const iRect = img.getBoundingClientRect();
    if (!cRect) {
      return iRect.bottom > 0 && iRect.top < window.innerHeight;
    }
    return iRect.bottom > cRect.top && iRect.top < cRect.bottom;
  }
}
