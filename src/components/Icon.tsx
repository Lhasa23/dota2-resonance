import {
  Crown,
  Flag,
  Flower2,
  Gem,
  Landmark,
  Layers,
  type LucideIcon,
  Route,
  Shield,
  Skull,
  Sparkles,
  Star,
  Timer,
} from 'lucide-react';
import type { IconKey } from '../types';

export const RULE_ICONS: Record<IconKey, LucideIcon> = {
  layers: Layers,
  route: Route,
  sparkles: Sparkles,
  landmark: Landmark,
  flower: Flower2,
  timer: Timer,
  flag: Flag,
  skull: Skull,
  shield: Shield,
  gem: Gem,
  crown: Crown,
  star: Star,
};

export function RuleIcon({
  icon,
  size = 20,
  strokeWidth = 1.9,
}: {
  icon: IconKey;
  size?: number;
  strokeWidth?: number;
}) {
  const Component = RULE_ICONS[icon] ?? Timer;
  return <Component size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
}
