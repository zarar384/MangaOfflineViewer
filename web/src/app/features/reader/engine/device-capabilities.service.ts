import { Injectable, signal, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

/**
 * Detects device and browser capabilities for reader behavior.
 */
@Injectable({ providedIn: 'root' })
export class DeviceCapabilitiesService {
  private readonly platformId = inject(PLATFORM_ID);
  private get isBrowser(): boolean { return isPlatformBrowser(this.platformId); }

  readonly supportsImageDecode = signal(
    this.isBrowser && typeof HTMLImageElement.prototype.decode === 'function'
  );
}
