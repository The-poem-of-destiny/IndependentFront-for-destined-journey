import type { CombatState } from '@engine/combat/sandbox/types';
import type { CombatRosterEntry, CombatSetup } from '@engine/turn/combat/model';
import type { CombatFlowEntry } from '../../../stores/game-store';

/** 原战斗面板的楼层数据源。主持和主叙事各自只接收本阶段的玩家意图。 */
export interface FloorBattle {
  open: boolean;
  minimized: boolean;
  phase: 'setup' | 'active' | 'report' | 'pending';
  roster: CombatRosterEntry[];
  setup?: CombatSetup;
  state?: CombatState;
  flow: CombatFlowEntry[];
  busy: boolean;
  hosting: boolean;
  locked?: boolean;
  error?: string;
  actor?: string;
  start(setup: CombatSetup): void;
  act(text: string): void;
  resume(): void;
  stop(): void;
  abandon(): void;
  restart(): void;
  confirm(text?: string): void;
  minimize(): void;
  close(): void;
}
