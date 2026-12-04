import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

export interface PickerItem {
  id: string;
  label: string;
  /** How many readings the chart holds, already formatted. */
  detail: string;
}

export interface PickerGroup {
  id: string;
  label: string;
  items: PickerItem[];
}

interface HistoryChartPickerProps {
  groups: PickerGroup[];
  shown: ReadonlySet<string>;
  /** Shows (`true`) or hides every chart in `ids`. */
  onSetShown: (ids: string[], show: boolean) => void;
}

/** The search box appears once the list is this long. */
const SEARCH_FROM = 9;

/** A button that opens a searchable, grouped list of which charts to show. */
export const HistoryChartPicker = ({
  groups,
  shown,
  onSetShown,
}: HistoryChartPickerProps) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');

  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const needle = query.trim().toLowerCase();
  const matching = groups
    .map((group) => ({
      ...group,
      items: needle
        ? group.items.filter((item) =>
            item.label.toLowerCase().includes(needle)
          )
        : group.items,
    }))
    .filter((group) => group.items.length > 0);
  const matchingIds = matching.flatMap((group) =>
    group.items.map((item) => item.id)
  );
  const shownCount = groups.reduce(
    (sum, group) =>
      sum + group.items.filter((item) => shown.has(item.id)).length,
    0
  );

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2 rounded-full"
          aria-label={t(
            'reports.history.picker.label',
            'Choose which measurements to show'
          )}
        >
          {t('reports.history.picker.button', {
            defaultValue: 'Measurements · {{shown}} of {{total}}',
            shown: shownCount,
            total,
          })}
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[min(70vh,30rem)] w-[min(calc(100vw-2.5rem),22rem)] flex-col p-0"
      >
        <div className="space-y-2 border-b p-3">
          {total >= SEARCH_FROM && (
            <Input
              type="search"
              value={query}
              placeholder={t(
                'reports.history.picker.search',
                'Search measurements'
              )}
              aria-label={t(
                'reports.history.picker.search',
                'Search measurements'
              )}
              className="h-8 text-xs"
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => onSetShown(matchingIds, true)}
            >
              {t('reports.history.picker.all', 'Show all')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => onSetShown(matchingIds, false)}
            >
              {t('reports.history.picker.none', 'Hide all')}
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pt-2">
          {matching.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {t('reports.history.picker.empty', 'Nothing matches')}
            </p>
          )}
          {matching.map((group) => (
            <fieldset key={group.id} className="mt-2 first:mt-0">
              <legend className="py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </legend>
              {group.items.map((item) => (
                <label
                  key={item.id}
                  className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1.5 text-sm hover:bg-muted/60"
                >
                  <Checkbox
                    checked={shown.has(item.id)}
                    onCheckedChange={(checked) =>
                      onSetShown([item.id], checked === true)
                    }
                  />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {item.detail}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
};
