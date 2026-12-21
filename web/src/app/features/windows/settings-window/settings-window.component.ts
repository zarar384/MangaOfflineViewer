import { CommonModule } from '@angular/common';
import { Component, EventEmitter, inject, Input, Output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService, SupportedLangs } from '../../../core/services/language.service';
import { UiStateService } from '../../../core/services/ui-state.service';
import { MolvModule } from '../../../shared/components/molv-module.component';
import { WindowComponent } from '../../../shared/components/window/window.component';

@Component({
  selector: 'settings-window',
  imports: [CommonModule, WindowComponent, MolvModule, TranslocoPipe],
  templateUrl: './settings-window.component.html',
  styleUrl: './settings-window.component.css',
  standalone: true
})
export class SettingsWindowComponent {
  @Input() isVisible = false;
  @Output() closeWindow = new EventEmitter<void>();

  private uiState = inject(UiStateService);

  // LANGUAGE SETTINGS
  language: SupportedLangs = SupportedLangs.EN;

  // SW UPDATE
  readonly updateStatus = this.uiState.updateStatus;

  // Expose enum to template
  supportedLangs = SupportedLangs;

  // BLURRED CONTENT 
  readonly showBlurredContent = this.uiState.showBlurredContent;
  readonly hideBlurredManga = this.uiState.hideBlurredContent

  constructor(private langService: LanguageService) {
    this.language = this.uiState.getValue<SupportedLangs>('language') || this.langService.getLang();
  }

  onWindowClose() {
    this.closeWindow.emit();
  }

  // LANGUAGE SETTINGS
  onLangChange(lang: SupportedLangs) {
    this.language = lang;
    this.langService.setLang(lang);
    this.uiState.saveState({ language: lang });
  }

  // SW UPDATE 
  updateApp() {
    if (this.updateStatus() === 'failed') {
      void this.uiState.checkForUpdate();
    } else if (this.updateStatus() === 'ready') {
      // Reload into the prepared version without mixing two sets of lazy chunks.
      document.location.reload();
    }
  }

  // BLURRED CONTENT SETTINGS
  onShowBlurredContentChange(value: boolean): void {
    this.uiState.setShowBlurredContent(value);
  }

  onHideBlurredContentChange(value: boolean): void {
    this.uiState.setHideBlurredContent(value);
  }
}