import { Component, DestroyRef, HostListener, inject, NgZone } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LayoutComponent } from './features/layout/layout.component';
import { MolvLoaderComponent } from './shared/components/molv-loader/molv-loader.component';
import { SwUpdate } from '@angular/service-worker';
import { SeedService } from './core/services/seed.service';
import { LoadingService } from './core/services/loading.service';
import { UiStateService } from './core/services/ui-state.service';

@Component({
  selector: 'app-root',
  template: `
    <app-manga-layout></app-manga-layout>
    <molv-loader></molv-loader>
  `,
  standalone: true,
  imports: [LayoutComponent, MolvLoaderComponent]
})
export class AppComponent {

  private updates = inject(SwUpdate, { optional: true });

  constructor(
    private seedService: SeedService,
    private loading: LoadingService,
    private uiState: UiStateService,
    private zone: NgZone
  ) {
    if (!this.updates?.isEnabled) return;

    this.updates.versionUpdates.pipe(takeUntilDestroyed()).subscribe(event => {
      switch (event.type) {
        case 'VERSION_DETECTED':
          this.uiState.setUpdateStatus('installing');
          break;
        case 'VERSION_READY':
          this.uiState.setUpdateStatus('ready');
          break;
        case 'VERSION_INSTALLATION_FAILED':
          console.error('[SW] Update installation failed', event.version.hash, event.error);
          this.uiState.setUpdateStatus('failed');
          break;
        case 'NO_NEW_VERSION_DETECTED':
          // Another poll must not disable an update already waiting for a click.
          break;
      }
    });

    this.updates.unrecoverable.pipe(takeUntilDestroyed()).subscribe(event => {
      console.error('[SW] Unrecoverable state', event.reason);
      document.location.reload();
    });

    // A recurring timer inside Angular prevents registerWhenStable from
    // registering the worker until the 30-second fallback timeout.
    this.zone.runOutsideAngular(() => {
      const timer = setInterval(() => this.uiState.checkForUpdate(), 60_000);
      inject(DestroyRef).onDestroy(() => clearInterval(timer));
    });
  }

  @HostListener('document:visibilitychange')
  @HostListener('window:online')
  onResume() {
    if (!document.hidden) void this.uiState.checkForUpdate();
  }

  async ngOnInit() {
    try {
      this.loading.show();
      await this.seedService.seedIfNeeded();
    } finally {
      this.loading.hide();
    }
  }
}