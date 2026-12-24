import { expect, test } from '@playwright/test';
import { serveMapLab } from './map-lab-fixture.js';

test('standalone map research controls fit small and landscape viewports without live tiles', async ({ page }) => {
  await serveMapLab(page);
  await page.route('https://unpkg.com/**', route => route.abort());
  for (const viewport of [{width:320,height:568},{width:390,height:844},{width:667,height:375}]) {
    await page.setViewportSize(viewport);
    await page.goto('/__test-map-lab/index.html');
    const map = page;
    await expect(map.locator('#status')).toHaveAttribute('data-load-state','error',{timeout:15000});
    const layout=await map.locator('body').evaluate(() => {
      const rect=id=>document.querySelector(id).getBoundingClientRect();
      const toolbar=rect('.toolbar'), controls=rect('.controls'), footer=rect('.bottom-bar');
      return {width:innerWidth,height:innerHeight,toolbarRight:toolbar.right,controlsRight:controls.right,
        controlsBottom:controls.bottom,footerTop:footer.top,footerLeft:footer.left,
        footerRight:footer.right,footerBottom:footer.bottom,
        target:rect('#dayStyle').height,prototypeVisible:getComputedStyle(document.querySelector('.prototype-label')).display!=='none'};
    });
    expect(layout.toolbarRight).toBeLessThanOrEqual(layout.width+1);
    expect(layout.controlsRight).toBeLessThanOrEqual(layout.width+1);
    expect(layout.footerRight).toBeLessThanOrEqual(layout.width+1);
    expect(layout.footerBottom).toBeLessThanOrEqual(layout.height+1);
    expect(layout.target).toBeGreaterThanOrEqual(44);
    expect(layout.prototypeVisible).toBe(true);
    expect(layout.controlsBottom<=layout.footerTop+1 || layout.controlsRight<=layout.footerLeft+1).toBe(true);
  }
});
