import lunar from '../../../../../core/stillwave/assets/lunar';
import still from '../../../../../core/stillwave/assets/still';
import afterglow from '../../../../../core/stillwave/assets/afterglow';
import pine from '../../../../../core/stillwave/assets/pine';
import imported from '../../../../../core/stillwave/assets/import';
import type { useStillwave } from '../hooks';

export type Model = ReturnType<typeof useStillwave>;
export type RoundButtonProps = {
  icon: string;
  label: string;
  onPress: () => void;
  size?: number;
  iconSize?: number;
  color?: string;
  background?: string;
  disabled?: boolean;
};

export const covers: Record<string, string> = { lunar, still, afterglow, pine, import: imported };
export const ink = '#10202a', muted = '#52636e', accent = '#1d5b75', paper = '#f2f6f8', soft = '#ffffffbd';
