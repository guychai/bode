<script setup>
defineProps({ n: Number });
</script>
<template><p :class="$style.x">{{ n + 1 }}</p></template>
<style module>.x { color: green }</style>
