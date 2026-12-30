<script>
let { n } = $props(); let twice = $derived(n * 2);
</script>
<p>{twice}</p>
<style>p { color: blue }</style>
