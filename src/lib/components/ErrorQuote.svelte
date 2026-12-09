<script lang="ts">
	let { quote }: { quote: string } = $props();
</script>

{#each quote.split('*') as part, index (index)}
	{#if index % 2}<em>{part}</em>{:else}{part}{/if}
{/each}
