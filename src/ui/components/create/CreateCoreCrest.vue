<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ index: number }>();
const variant = computed(() => props.index % 17);
</script>
<template>
  <svg
    class="core-crest"
    aria-hidden="true"
    viewBox="0 0 64 64"
    xmlns="http://www.w3.org/2000/svg"
    fill="currentColor"
    stroke-linejoin="round"
    stroke-linecap="round"
  >
    <g v-if="variant === 0">
      <path fill-rule="evenodd" d="M33 27Q31 18 38 7L38 16L43 9Q42 17 37 24Z" />
      <path
        fill-rule="evenodd"
        d="M2 55L22 37Q15 36 10 31L21 32Q10 29 6 22L19 26Q8 20 4 13L16 19Q9 11 8 3Q21 17 27 18Q32 21 32 30Q35 28 38 24Q45 14 53 23L63 25L53 28Q49 43 32 43L9 61L18 48Z M24 42Q39 37 44 30Q42 38 24 42Z M45 24a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M18 16Q27 21 29 30Q24 22 18 16Z"
      />
      <path
        transform="translate(53 10) scale(0.6)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <path
        transform="translate(50 46) scale(0.5)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
    </g>
    <g v-else-if="variant === 1">
      <path
        fill-rule="evenodd"
        d="M17 59Q23 49 25 23L20 20Q14 20 11 10Q20 9 25 15L26 17L28 9Q23 4 30 3Q36 5 31 10V14L36 13L38 9Q35 4 41 4Q48 7 41 11L40 15Q46 16 48 22L58 30Q62 35 55 40L42 36L37 32L35 36Q31 48 40 59Z M37 22Q40 18 44 23Q40 27 37 22Z M52 32Q57 30 56 35Z M28 26L35 29L32 35L27 33Z M26 36L31 38L31 44L24 44Z M24 47L30 46L34 52L30 56L22 54Z M16 13L22 17L22 18Z"
      />
      <path fill-rule="evenodd" d="M12 57L17 47L13 50L19 38L15 40L21 29L19 30L22 23Q21 44 14 57Z" />
      <path fill="none" stroke="currentColor" stroke-width="1.9" d="M44 35L48 39L54 40" />
    </g>
    <g v-else-if="variant === 2">
      <path
        fill-rule="evenodd"
        d="M26 11Q19 16 7 15L7 30Q7 48 29 59L24 52Q10 42 11 29L11 19Q20 19 26 15Z M15 26L23 28L26 46Q15 39 15 26Z"
      />
      <path fill="none" stroke="currentColor" stroke-width="2" d="M16 22L27 20" />
      <g transform="translate(64 0) scale(-1 1)">
        <path
          fill-rule="evenodd"
          d="M26 11Q19 16 7 15L7 30Q7 48 29 59L24 52Q10 42 11 29L11 19Q20 19 26 15Z M15 26L23 28L26 46Q15 39 15 26Z"
        />
        <path fill="none" stroke="currentColor" stroke-width="2" d="M16 22L27 20" />
      </g>
      <path
        fill-rule="evenodd"
        d="M32 2L37 7L34 11V17L49 19L53 16L52 24L38 22L35 46L32 54L29 46L26 22L12 24L11 16L15 19L30 17V11L27 7Z M31 23L34 23L32 45Z M32 16L35 19L32 22L29 19Z"
      />
    </g>
    <g v-else-if="variant === 3">
      <path
        fill-rule="evenodd"
        d="M30 40Q18 18 3 21L10 31Q13 43 30 43Q17 39 13 28Q23 35 30 40Z M27 46Q18 52 7 44Q15 58 27 46Z"
      />
      <g transform="translate(64 0) scale(-1 1)">
        <path
          fill-rule="evenodd"
          d="M30 40Q18 18 3 21L10 31Q13 43 30 43Q17 39 13 28Q23 35 30 40Z M27 46Q18 52 7 44Q15 58 27 46Z"
        />
      </g>
      <path
        fill-rule="evenodd"
        d="M32 4Q18 21 32 39Q46 21 32 4Z M32 13L34 24L32 34L30 24Z M32 44L37 51L32 61L27 51Z"
      />
    </g>
    <g v-else-if="variant === 4">
      <path
        fill-rule="evenodd"
        d="M43 5A28 28 0 1 0 59 43Q37 53 27 35Q16 14 43 5Z M10 31Q12 46 26 54Q7 48 10 31Z M18 23L20 28L18 33L16 28Z"
      />
      <path
        transform="translate(43 25) scale(1.5)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <path
        transform="translate(55 12) scale(0.6)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <path
        transform="translate(33 36) scale(0.5)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <circle cx="51" cy="36" r="2" />
      <circle cx="32" cy="15" r="1.7" />
    </g>
    <g v-else-if="variant === 5">
      <path
        fill-rule="evenodd"
        d="M2 32Q32 0 62 32Q32 64 2 32Z M8 32Q32 8 56 32Q32 56 8 32Z M21 32A11 11 0 1 0 43 32A11 11 0 1 0 21 32Z M32 24L35 32L32 40L29 32Z"
      />
      <path fill="none" stroke="currentColor" stroke-width="2.7" d="M12 11L17 17M12 53L17 47" />
      <g transform="translate(64 0) scale(-1 1)">
        <path fill="none" stroke="currentColor" stroke-width="2.7" d="M12 11L17 17M12 53L17 47" />
      </g>
      <path transform="translate(32 9) scale(0.7)" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z" />
      <path
        transform="translate(32 55) scale(0.7)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
    </g>
    <g v-else-if="variant === 6">
      <path
        fill-rule="evenodd"
        d="M14 41Q19 33 20 21Q21 13 37 9L57 3L49 17L44 12Q37 15 40 20L49 35Q30 33 14 41Z M19 35Q24 31 24 23Q24 17 35 13Q21 16 22 22Z M28 19Q31 25 36 24Q31 27 33 32Q30 27 24 28Q29 25 28 19Z"
      />
      <path
        fill-rule="evenodd"
        d="M3 47Q16 46 23 43L19 39Q31 35 43 37L40 40Q55 40 62 47Q49 58 25 58Q8 58 3 47Z M10 49Q23 54 53 45Q39 57 13 52Z M25 42L32 45L39 40Q34 39 25 42Z"
      />
      <path fill="none" stroke="currentColor" stroke-width="2" d="M5 45Q10 44 13 41M49 36L55 38" />
      <path
        transform="translate(10 23) scale(0.8)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <path
        transform="translate(56 28) scale(0.7)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <circle cx="14" cy="11" r="1.7" />
    </g>
    <g v-else-if="variant === 7">
      <path
        fill-rule="evenodd"
        d="M3 24L7 25L7 47Q21 45 31 53L31 58Q23 52 3 53Z M10 19Q24 19 31 29V50Q23 43 10 44Z M13 23L13 41Q22 40 28 45L28 30Q21 23 13 23Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="2.3"
        d="M16 29Q21 29 25 33M16 35Q21 35 25 38M15 10L21 16M24 4L26 10"
      />
      <g transform="translate(64 0) scale(-1 1)">
        <path
          fill-rule="evenodd"
          d="M3 24L7 25L7 47Q21 45 31 53L31 58Q23 52 3 53Z M10 19Q24 19 31 29V50Q23 43 10 44Z M13 23L13 41Q22 40 28 45L28 30Q21 23 13 23Z"
        />
        <path
          fill="none"
          stroke="currentColor"
          stroke-width="2.3"
          d="M16 29Q21 29 25 33M16 35Q21 35 25 38M15 10L21 16M24 4L26 10"
        />
      </g>
      <path
        transform="translate(32 15) scale(1.2)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <circle cx="32" cy="55" r="3.5" />
    </g>
    <g v-else-if="variant === 8">
      <path
        fill-rule="evenodd"
        d="M32 3L52 20L47 46L32 61L16 46L11 20Z M32 9L16 22L23 25Z M35 11L41 25L48 22Z M32 16L26 27L32 52L38 27Z M17 26L20 43L28 51L23 29Z M47 26L41 29L36 51L44 43Z"
      />
      <path transform="translate(9 43) scale(0.6)" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z" />
      <path
        transform="translate(53 11) scale(0.7)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
    </g>
    <g v-else-if="variant === 9">
      <path
        fill-rule="evenodd"
        d="M3 17L19 31L32 10L45 31L61 17L53 47H11Z M11 30L15 42H25Z M32 21L27 33L32 41L37 33Z M53 30L39 42H49Z M12 51H52L50 56H14Z"
      />
      <circle cx="5" cy="11" r="3" />
      <circle cx="59" cy="11" r="3" />
      <circle cx="32" cy="5" r="3" />
    </g>
    <g v-else-if="variant === 10">
      <path
        fill-rule="evenodd"
        d="M5 15L18 16L11 5L33 14L29 4L43 17L54 19L50 23L61 30L56 39L47 36L35 40L40 34L32 29Q17 32 33 52L43 60L14 58L8 47L13 48Q5 35 19 25L11 25L16 21Z M33 20L44 22Q42 28 33 20Z M25 30Q10 38 25 52Q5 40 25 30Z"
      />
      <circle cx="54" cy="31" r="1.7" />
    </g>
    <g v-else-if="variant === 11">
      <path
        fill-rule="evenodd"
        d="M30 4L10 27L20 24L4 44L20 40L12 51L28 45L24 60L32 56L32 29L20 36L30 23Z"
      />
      <g transform="translate(64 0) scale(-1 1)">
        <path
          fill-rule="evenodd"
          d="M30 4L10 27L20 24L4 44L20 40L12 51L28 45L24 60L32 56L32 29L20 36L30 23Z"
        />
      </g>
      <path
        transform="translate(51 10) scale(0.7)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
    </g>
    <g v-else-if="variant === 12">
      <path
        fill-rule="evenodd"
        d="M8 58L19 41Q14 24 35 13L33 20L41 9L59 3L55 20L45 26L53 25Q49 33 41 36L31 36L37 39Q31 44 22 44L12 60Z M21 41L49 12Q30 26 21 41Z"
      />
      <path fill="none" stroke="currentColor" stroke-width="2.5" d="M26 54H55M36 59H48" />
    </g>
    <g v-else-if="variant === 13">
      <path
        fill-rule="evenodd"
        d="M5 25H46V29Q64 24 60 39Q56 48 42 46L37 51H16Q5 44 5 25Z M46 34L44 42Q56 41 55 35Q54 31 46 34Z M11 30Q12 43 21 47Q15 40 15 30Z M4 54H51L42 58H14Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="3"
        d="M20 20C12 11 25 12 21 4M31 20C23 11 37 12 33 4"
      />
      <path
        transform="translate(46 15) scale(0.7)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
    </g>
    <g v-else-if="variant === 14">
      <path
        fill-rule="evenodd"
        d="M6 15L28 6L31 13L14 20L19 48L15 50Z M18 18L50 8L60 47L28 57Z M23 21L31 52L55 44L47 13Z"
      />
      <path
        transform="translate(39 32) scale(1.3)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <circle cx="29" cy="25" r="1.7" />
      <circle cx="49" cy="40" r="1.7" />
    </g>
    <g v-else-if="variant === 15">
      <path
        fill-rule="evenodd"
        d="M32 3A20 20 0 1 1 32 43A20 20 0 1 1 32 3Z M32 7A16 16 0 1 0 32 39A16 16 0 1 0 32 7Z M32 44Q41 54 32 62Q23 54 32 44Z"
      />
      <path
        transform="translate(32 23) scale(1.5)"
        d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z"
      />
      <path fill-rule="evenodd" d="M19 35L17 43Q9 46 10 55Q19 52 20 45L22 37Z" />
      <circle cx="23" cy="14" r="1.7" />
      <g transform="translate(64 0) scale(-1 1)">
        <path fill-rule="evenodd" d="M19 35L17 43Q9 46 10 55Q19 52 20 45L22 37Z" />
        <circle cx="23" cy="14" r="1.7" />
      </g>
    </g>
    <g v-else>
      <path
        fill-rule="evenodd"
        d="M10 44Q16 39 16 26Q16 16 26 12Q26 3 32 3Q38 3 38 12Q48 16 48 26Q48 39 54 44Z M20 38L24 37Q21 22 30 16Q19 17 20 38Z M30 11H34Q34 5 30 11Z M9 47H55L58 52H6Z M26 55H38Q32 67 26 55Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        d="M5 30Q5 18 14 11M10 32Q9 22 14 18"
      />
      <g transform="translate(64 0) scale(-1 1)">
        <path
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          d="M5 30Q5 18 14 11M10 32Q9 22 14 18"
        />
      </g>
    </g>
  </svg>
</template>
