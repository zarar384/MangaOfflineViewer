import { CommonModule } from '@angular/common';
import { AfterViewChecked, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, SimpleChanges, ViewChild } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { UiStateService } from '../../../core/services/ui-state.service';
import { isIOS } from '../../utils/constants';

@Component({
  selector: 'app-window',
  imports: [CommonModule, CdkTrapFocus],
  templateUrl: './window.component.html',
  styleUrls: ['./window.component.css'],
  standalone: true
})
export class WindowComponent implements OnInit, OnChanges, AfterViewChecked, OnDestroy {
  @Input() visible = true;
  @Input() title = 'Window';
  @Input() width = '400px';
  @Input() height = '300px';
  @Input() position: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' = 'center';
  @Input() showClose = true;
  @Input() closeDisabled = false;
  @Input() showHide = false;
  @Input() showTransparency = false;
  @Input() blockBackground = true;
  @Input() modal = false;
  @Input() returnFocusTo: HTMLElement | null = null;

  @Output() close = new EventEmitter<void>();
  @ViewChild('window') private window?: ElementRef<HTMLElement>;
  @ViewChild(CdkTrapFocus) private focusTrap?: CdkTrapFocus;
  private returnFocus: HTMLElement | null = null;
  private captureFocus = false;
  private restoreFocus = false;
  private recoverFocus = false;
  private inertedElements: HTMLElement[] = [];

  constructor(private uiState: UiStateService, private host: ElementRef<HTMLElement>) { }
  ngOnInit() {
    // only restore collapsed state if showHide is true
    this.isCollapsed = this.showHide ? this.uiState.getValue<boolean>('windowSettingCollapsed') ?? false : false;
    this.isTransparent = this.showTransparency ? this.uiState.getValue<boolean>('windowSettingTransparent') ?? false : false;

  }

  ngOnChanges(changes: SimpleChanges): void {
    const visibility = changes['visible'];
    if (visibility?.currentValue && this.modal) {
      this.blockPage();
      this.returnFocus = this.returnFocusTo ?? (
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      );
      this.captureFocus = true;
    } else if (visibility && !visibility.currentValue && visibility.previousValue && this.modal) {
      this.releasePage();
      this.restoreFocus = true;
    }

    const closeDisabled = changes['closeDisabled'];
    if (this.modal && this.visible &&
        closeDisabled?.previousValue === true &&
        closeDisabled.currentValue === false) {
      this.recoverFocus = true;
    }
  }

  ngAfterViewChecked(): void {
    if (this.captureFocus && this.focusTrap) {
      this.captureFocus = false;
      void this.focusTrap.focusTrap.focusInitialElementWhenReady();
    }
    if (this.recoverFocus && this.window) {
      this.recoverFocus = false;
      if (!this.window.nativeElement.contains(document.activeElement)) {
        void this.focusTrap?.focusTrap.focusInitialElementWhenReady();
      }
    }
    if (this.restoreFocus) {
      this.restoreFocus = false;
      if (this.returnFocus?.isConnected) this.returnFocus.focus();
      this.returnFocus = null;
    }
  }

  ngOnDestroy(): void {
    this.releasePage();
  }

  onClose() {
    if (!this.closeDisabled) this.close.emit();
  }

  onKeydown(event: KeyboardEvent): void {
    if (this.modal && event.key === 'Escape') {
      event.preventDefault();
      this.onClose();
    }
  }

  isCollapsed = false;
  isTransparent = false;

  get styles() {
    if (isIOS) {
      return {
        width: '100vw',
        maxWidth: '100%',        
        height: `min(60vh, ${this.height})`, // vh - portable on iOS Safari 
        ...this.getPositionStyle()
      };
    }

    return {
      width: this.width,
      height: this.height,
      ...this.getPositionStyle()
    };
  }

  private getPositionStyle() {
    switch (this.position) {
      case 'center': return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
      case 'top-left': return { top: '0', left: '0' };
      case 'top-right': return { top: '0', right: '0' };
      case 'bottom-left': return { bottom: '0', left: '0' };
      case 'bottom-right': return { bottom: '0', right: '0' };
      default: return {};
    }
  }


  toggleCollapse() {
    this.isCollapsed = !this.isCollapsed;
    this.uiState.saveState({
      windowSettingCollapsed: this.isCollapsed
    });
  }

  toggleTransparency() {
    this.isTransparent = !this.isTransparent;
    this.uiState.saveState({
      windowSettingTransparent: this.isTransparent
    });
  }

  private blockPage(): void {
    if (this.inertedElements.length) return;

    let branch: HTMLElement = this.host.nativeElement;
    while (branch.parentElement && branch !== document.body) {
      for (const sibling of branch.parentElement.children) {
        if (!(sibling instanceof HTMLElement) || sibling === branch || sibling.hasAttribute('inert')) continue;
        sibling.setAttribute('inert', '');
        this.inertedElements.push(sibling);
      }
      branch = branch.parentElement;
    }
  }

  private releasePage(): void {
    this.inertedElements.forEach(element => element.removeAttribute('inert'));
    this.inertedElements = [];
  }
}
