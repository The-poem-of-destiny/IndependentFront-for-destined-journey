import { createApp } from 'vue';
import '../../src/ui/themes/variables.css';
import TurnReplay from '../../src/ui/components/game/TurnReplay.vue';
import { referenceRules } from './adapter.mjs';
createApp(TurnReplay, { rules: referenceRules }).mount('#app');
