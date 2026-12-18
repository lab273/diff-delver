import { appColors } from '#lib/ui/app-colors.ts';
import type { RequestHandler } from './$types';

/** One app identity. Until the device reports its theme, leave system colours to the browser. */
export const GET: RequestHandler = ({ url }) => {
	const theme = url.searchParams.get('theme');
	const colors = theme === 'dark' || theme === 'light' ? appColors[theme] : undefined;
	return Response.json(
		{
			...colors,
			id: '/',
			name: 'diff delver',
			short_name: 'diff delver',
			description: 'Review Git changes and pull requests.',
			start_url: '/',
			scope: '/',
			display: 'standalone',
			icons: [
				{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
				{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
				{
					src: '/icon-maskable.png',
					sizes: '512x512',
					type: 'image/png',
					purpose: 'maskable'
				}
			]
		},
		{ headers: { 'content-type': 'application/manifest+json' } }
	);
};
