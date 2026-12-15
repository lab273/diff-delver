<!-- Decorative beside the text that describes the pending action. -->
<span data-sync-spinner aria-hidden="true"></span>

<style>
	span {
		display: inline-block;
		vertical-align: middle;
		flex: none;
		width: 1em;
		height: 1em;
		box-sizing: border-box;
		border: 2px solid currentColor;
		border-right-color: transparent;
		border-radius: var(--radius-round);
	}
	@media (prefers-reduced-motion: no-preference) {
		span {
			animation: spin 0.85s linear infinite;
		}
	}
	@keyframes spin {
		to {
			transform: rotate(1turn);
		}
	}
</style>
