(function () {
	const isRecipePage = /(?:^|\/)recipes\/(?!$|index(?:\.html)?$|README(?:\.html)?$)[^/]+$/i.test(
		window.location.pathname
	);
	if (!isRecipePage) return;

	function init() {
		const main = document.querySelector('main');
		if (!main || main.querySelector('.cook-mode-container')) return;

		const container = document.createElement('div');
		container.className = 'cook-mode-container';

		const cookMode = document.createElement('button');
		cookMode.type = 'button';
		cookMode.id = 'cookMode';
		cookMode.className = 'cook-mode-btn';
		cookMode.setAttribute('aria-pressed', 'false');
		cookMode.textContent = 'Activate Cook Mode';

		const shareBtn = document.createElement('button');
		shareBtn.type = 'button';
		shareBtn.id = 'shareIngredients';
		shareBtn.className = 'share-ingredients-btn';
		shareBtn.textContent = 'Share Ingredients';

		const statusEl = document.createElement('span');
		statusEl.id = 'cookModeStatus';
		statusEl.className = 'cook-mode-status';
		statusEl.setAttribute('aria-live', 'polite');

		container.append(cookMode, shareBtn, statusEl);

		const firstH2 = main.querySelector('h2');
		const firstH1 = main.querySelector('h1');
		if (firstH2) {
			firstH2.before(container);
		} else if (firstH1) {
			firstH1.after(container);
		} else {
			main.prepend(container);
		}

		function extractNodeText(node) {
			if (!node) return '';
			if (node.nodeType === Node.TEXT_NODE) {
				return node.nodeValue || '';
			}
			if (node.nodeType !== Node.ELEMENT_NODE) {
				return '';
			}
			const tag = node.tagName.toLowerCase();
			if (tag === 'ul' || tag === 'ol' || tag === 'script') {
				return '';
			}
			if (tag === 'br') {
				return ' ';
			}
			let out = '';
			for (const child of node.childNodes) {
				out += extractNodeText(child);
			}
			return out;
		}

		function cleanIngredientText(raw) {
			return raw.replace(/\s+/g, ' ').trim();
		}

		function collectListItems(listEl, items) {
			for (const child of listEl.children) {
				if (child.tagName.toLowerCase() !== 'li') continue;
				const text = cleanIngredientText(extractNodeText(child));
				if (text) items.push(text);
				for (const sub of child.children) {
					const subTag = sub.tagName.toLowerCase();
					if (subTag === 'ul' || subTag === 'ol') {
						collectListItems(sub, items);
					}
				}
			}
		}

		function collectIngredientsFrom(startEl) {
			const items = [];
			let inIngredients = false;
			let el = startEl;
			while (el) {
				const tag = el.tagName.toLowerCase();
				if (tag === 'h1') break;
				if (tag === 'h2' || tag === 'h3') {
					const headingText = (el.textContent || '').trim();
					if (!inIngredients) {
						if (/ingredient/i.test(headingText)) {
							inIngredients = true;
						}
					} else if (
						tag === 'h2' &&
						/\b(instructions?|directions?|method|steps?|preparation)\b/i.test(headingText)
					) {
						break;
					}
				} else if (inIngredients && (tag === 'ul' || tag === 'ol')) {
					collectListItems(el, items);
				}
				el = el.nextElementSibling;
			}
			return items;
		}

		function getRecipeTitle() {
			if (firstH1 && firstH1.textContent.trim()) {
				return firstH1.textContent.trim();
			}
			return document.title.replace(/\s*-\s*Matt Cofer\s*$/, '').trim() || 'Ingredients';
		}

		function getIngredientsList() {
			let items = collectIngredientsFrom(container.nextElementSibling);
			if (items.length === 0) {
				items = collectIngredientsFrom(main.firstElementChild);
			}
			return items;
		}

		async function copyTextFallback(text) {
			if (navigator.clipboard && navigator.clipboard.writeText) {
				try {
					await navigator.clipboard.writeText(text);
					return;
				} catch (err) {
					console.warn(`Clipboard API failed, trying execCommand fallback: ${err.name}`);
				}
			}
			const textarea = document.createElement('textarea');
			textarea.value = text;
			textarea.setAttribute('readonly', '');
			textarea.style.position = 'fixed';
			textarea.style.opacity = '0';
			document.body.appendChild(textarea);
			textarea.select();
			const ok = document.execCommand('copy');
			document.body.removeChild(textarea);
			if (!ok) {
				throw new Error('execCommand copy returned false');
			}
		}

		let shareFeedbackTimer = null;
		function flashShareButton(label, highlight) {
			if (shareFeedbackTimer) clearTimeout(shareFeedbackTimer);
			shareBtn.textContent = label;
			shareBtn.classList.toggle('active', Boolean(highlight));
			shareFeedbackTimer = setTimeout(() => {
				shareBtn.textContent = 'Share Ingredients';
				shareBtn.classList.remove('active');
				shareFeedbackTimer = null;
			}, 2000);
		}

		async function shareIngredients() {
			const items = getIngredientsList();
			if (items.length === 0) {
				flashShareButton('No Ingredients Found', false);
				return;
			}
			const title = getRecipeTitle();
			const text = items.join('\n');

			if (navigator.share) {
				try {
					await navigator.share({ title, text });
					return;
				} catch (err) {
					if (err && err.name === 'AbortError') {
						return;
					}
					console.error(`Web Share failed: ${err.name}, ${err.message}`);
				}
			}

			try {
				await copyTextFallback(text);
				flashShareButton('Copied Ingredients!', true);
			} catch (err) {
				console.error(`Clipboard copy failed: ${err.name}, ${err.message}`);
				flashShareButton('Share Failed', false);
			}
		}

		shareBtn.addEventListener('click', shareIngredients);

		if (!('wakeLock' in navigator)) {
			cookMode.disabled = true;
			cookMode.textContent = 'Cook Mode Not Supported';
			statusEl.textContent = '(Screen Wake Lock API not supported in this browser)';
			return;
		}

		let wakeLock = null;
		let isCookModeActive = false;
		let wakeLockPending = false;

		async function requestWakeLock() {
			if (wakeLockPending || wakeLock) return;
			wakeLockPending = true;
			try {
				const sentinel = await navigator.wakeLock.request('screen');
				if (!isCookModeActive) {
					try {
						await sentinel.release();
					} catch (_) {}
					return;
				}
				wakeLock = sentinel;
				updateUI(true);

				sentinel.addEventListener('release', () => {
					if (wakeLock === sentinel) {
						wakeLock = null;
					}
					if (!isCookModeActive) {
						updateUI(false);
					} else if (document.visibilityState !== 'visible') {
						updateStatus('Paused (tab in background)');
					} else {
						isCookModeActive = false;
						updateUI(false, 'Screen wake lock was released by the system');
					}
				});
			} catch (err) {
				console.error(`Wake Lock failed: ${err.name}, ${err.message}`);
				isCookModeActive = false;
				wakeLock = null;
				updateUI(false, `Failed: ${err.message}`);
			} finally {
				wakeLockPending = false;
			}
		}

		async function releaseWakeLock() {
			isCookModeActive = false;
			if (wakeLock) {
				const sentinel = wakeLock;
				wakeLock = null;
				try {
					await sentinel.release();
				} catch (err) {
					console.error(`Wake Lock release failed: ${err.name}, ${err.message}`);
				}
			}
			updateUI(false);
		}

		async function toggleCookMode() {
			if (isCookModeActive) {
				await releaseWakeLock();
			} else {
				isCookModeActive = true;
				await requestWakeLock();
			}
		}

		function updateUI(active, errorMsg) {
			cookMode.setAttribute('aria-pressed', active ? 'true' : 'false');
			if (active) {
				cookMode.textContent = 'Deactivate Cook Mode';
				cookMode.classList.add('active');
				updateStatus('☀️ Screen will stay awake');
			} else {
				cookMode.textContent = 'Activate Cook Mode';
				cookMode.classList.remove('active');
				if (errorMsg) {
					updateStatus(`⚠️ ${errorMsg}`);
				} else {
					updateStatus('');
				}
			}
		}

		function updateStatus(msg) {
			statusEl.textContent = msg;
		}

		document.addEventListener('visibilitychange', async () => {
			if (isCookModeActive && document.visibilityState === 'visible' && !wakeLock) {
				await requestWakeLock();
			}
		});

		cookMode.addEventListener('click', toggleCookMode);
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init);
	} else {
		init();
	}
})();
