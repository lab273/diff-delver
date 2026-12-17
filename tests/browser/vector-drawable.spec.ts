import { expect, test, type Locator } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

const icon = (fill: string) => `<vector xmlns:android="http://schemas.android.com/apk/res/android"
 android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
 <group android:translateX="4">
  <clip-path android:pathData="M0,0H8V24H0Z"/>
  <path android:fillColor="${fill}" android:pathData="M0,0H24V24H0Z"/>
 </group>
 <path android:strokeWidth="2" android:strokeColor="#00f" android:pathData="M0,22H24"/>
</vector>\n`;

async function samples(picture: Locator) {
	return picture.evaluate(async (img: HTMLImageElement) => {
		await img.decode();
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 24;
		const context = canvas.getContext('2d');
		if (context === null) throw new Error('No canvas');
		context.drawImage(img, 0, 0);
		return (
			[
				[2, 8],
				[6, 8],
				[14, 8],
				[20, 22]
			] as const
		).map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data));
	});
}

test('vector previews compare saved pixels and leave the XML available', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const path = 'drawable/icon.xml';
		await repo.write(path, icon('#80ff0000'));
		await repo.write('drawable/theme.xml', icon('#fff'));
		await repo.git('add', path, 'drawable/theme.xml');
		await repo.git('commit', '--quiet', '-m', 'Icon');
		await repo.write(path, icon('#00ff00'));
		await repo.write('drawable/theme.xml', icon('?attr/colorPrimary'));

		const { address } = await world.command([], directory);
		await repo.write(path, icon('#000'));
		await page.goto(address);
		const part = page.getByRole('article', { name: path });
		const before = part.getByRole('img', { name: 'Before: ' + path });
		await expect(before).toBeVisible();
		const clear = [0, 0, 0, 0];
		const blue = [0, 0, 255, 255];
		expect(await samples(before)).toEqual([clear, [255, 0, 0, 128], clear, blue]);
		expect(await samples(part.getByRole('img', { name: 'After: ' + path }))).toEqual([
			clear,
			[0, 255, 0, 255],
			clear,
			blue
		]);
		await part.getByRole('button', { name: 'Pixel difference' }).click();
		await expect(part.getByRole('img', { name: /The pixels that changed/ })).toBeVisible();
		await part.getByRole('button', { name: 'Side by side' }).click();
		await expect(before).toBeVisible();
		await part.getByText('Vector preview', { exact: true }).click();
		await expect(before).toBeHidden();
		await expect(part.getByText('#00ff00', { exact: false }).first()).toBeVisible();
		const themed = page.getByRole('article', { name: 'drawable/theme.xml' });
		await expect(themed).toContainText('needs an app resource or theme');
		await expect(themed.getByRole('img', { name: 'Before: drawable/theme.xml' })).toBeVisible();
		await expect(themed.getByRole('img', { name: 'After: drawable/theme.xml' })).toHaveCount(0);

		// The working copy changed to black after the first snapshot. Compare
		// against the saved green version, not the red base of the whole diff.
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await page.getByRole('button', { name: 'Update', exact: true }).click();
		await page.getByRole('button', { name: 'Since version 1', exact: true }).click();
		expect(await samples(part.getByRole('img', { name: 'Version 1: ' + path }))).toEqual([
			clear,
			[0, 255, 0, 255],
			clear,
			blue
		]);
		expect(await samples(part.getByRole('img', { name: 'Now: ' + path }))).toEqual([
			clear,
			[0, 0, 0, 255],
			clear,
			blue
		]);
	} finally {
		await world.close();
	}
});
