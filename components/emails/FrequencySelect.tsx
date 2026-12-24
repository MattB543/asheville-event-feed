import { FREQUENCY_LABELS, type AlertFrequency } from '@/lib/emails/filters';

/** How often an alert is sent. */
export default function FrequencySelect({
  value,
  label,
  onChange,
  disabled,
}: {
  value: AlertFrequency;
  /** The alert it belongs to, for screen readers */
  label: string;
  onChange: (frequency: AlertFrequency) => void;
  disabled?: boolean;
}) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value as AlertFrequency)}
      disabled={disabled}
      aria-label={`How often: ${label}`}
      // 16px on phones, or iOS zooms the page when it opens
      className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-base text-gray-900 disabled:opacity-60 sm:w-auto sm:text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
    >
      {(Object.keys(FREQUENCY_LABELS) as AlertFrequency[]).map((frequency) => (
        <option key={frequency} value={frequency}>
          {FREQUENCY_LABELS[frequency]}
        </option>
      ))}
    </select>
  );
}
