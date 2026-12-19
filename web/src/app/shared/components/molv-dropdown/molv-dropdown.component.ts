import { Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  selector: 'molv-dropdown',
  templateUrl: './molv-dropdown.component.html',
  styleUrls: ['./molv-dropdown.component.css'],
  standalone: false,
})
export class MolvDropdownComponent {
  @Input() options: { value: any; label: string }[] = [];
  @Input() value: any;
  @Input() placeholder: string = '';
  @Input() disabled = false;
  @Input() resetAfterChange = false;

  @Output() valueChange = new EventEmitter<any>();

  onValueChange(value: any, select: HTMLSelectElement): void {
    this.value = value;
    this.valueChange.emit(value);
    if (this.resetAfterChange) {
      this.value = null;
      select.selectedIndex = 0;
    }
  }
}
