import { Component, EventEmitter, Input, Output, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { debounceTime, Subject } from 'rxjs';
import { TranslocoPipe } from '@jsverse/transloco';
import { SearchTagKey, SearchToken } from 'src/app/shared/models/search-token.model';
import { parseQuery } from 'src/app/shared/utils/search';

@Component({
  selector: 'molv-search',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    TranslocoPipe
  ],
  templateUrl: './molv-search.component.html',
  styleUrls: ['./molv-search.component.css']
})
export class MolvSearchComponent
  implements OnInit {

  @Input()
  value = '';

  @Output()
  searchChange = new EventEmitter<{
    tokens: SearchToken[];
    query: string;
  }>();

  search = signal('');

  // ghost text for autocompletion suggestions
  suggestion = signal('');

  private searchSubject =
    new Subject<SearchToken[]>();

  ngOnInit() {
    this.updateSearch(this.value);
  }

  constructor() {
    // debounce
    this.searchSubject
      .pipe(debounceTime(300))
      .subscribe(tokens => {

        this.searchChange.emit({
          tokens,
          query: this.search()
        });
      });
  }

  onInput(value: string) {
    this.updateSearch(value);
  }

  private updateSearch(value: string) {
    this.search.set(value);

    // keep the ghost text tied to the same value as the input
    this.suggestion.set(this.getSuggestion(value));

    this.searchSubject.next(
      parseQuery(value)
    );
  }

  // reset
  clear() {
    this.updateSearch('');
  }

  // mobile / fallback
  onClick() {
    this.applySuggestion();
  }

  // public wrapper
  applySuggestion() {
    this.applySuggestionInternal();
  }

  onKeyDown(event: KeyboardEvent) {
    // desktop TAB
    if (event.key === 'Tab' && this.getSuggestion(this.search())) {

      event.preventDefault();

      this.applySuggestionInternal();
    }
  }

  getSuggestion(value: string): string {
    // get last typed token
    const parts = value.split(' ');

    const last = parts[parts.length - 1]?.toLowerCase() ?? '';

    // no suggestion if empty or already a tag
    if (!last || last.includes(':')) {
      return '';
    }

    // find matching tag key
    const match = Object.values(SearchTagKey).find(k => k.startsWith(last));

    // no suggestion if exact match
    if (!match || match === last) {
      return '';
    }

    // return only remaining part
    return match.slice(last.length) + ':';
  }

  private applySuggestionInternal(): void {
    const value = this.search();
    const suggestion = this.getSuggestion(value);

    if (!suggestion) {
      return;
    }

    // replace last token
    const parts = value.split(' ');

    const lastIndex = parts.length - 1;

    parts[lastIndex] = (parts[lastIndex] ?? '') + suggestion;

    const newValue = parts.join(' ') + ' ';

    this.updateSearch(newValue);
  }
}