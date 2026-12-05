import { Component, computed, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LoadingService } from '../../../core/services/loading.service';

@Component({
  selector: 'molv-loader',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="overlay" [class.visible]="isVisible()" [class.inline]="inline()" [class.compact]="compact()">
      <div class="spinner"></div>
    </div>
  `,
  styleUrls: ['./molv-loader.component.css']
})
export class MolvLoaderComponent {

  private loadingService = inject(LoadingService);

  // override global loading state when the same loader is used locally
  readonly visible = input<boolean | null>(null);
  readonly inline = input(false);
  readonly compact = input(false);

  loading = this.loadingService.isLoading;
  isVisible = computed(() => this.visible() ?? this.loading());
}
