<script lang="ts">
	import { goto } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let email = $state('');
	let password = $state('');
	let pending = $state(false);
	let message = $state('');
	let showPassword = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		message = '';
		pending = true;
		try {
			const res = await fetch('/api/auth/sign-in/email', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ email: email.trim(), password, rememberMe: true })
			});
			if (res.ok) {
				password = '';
				await goto(data.suite, { invalidateAll: true });
				return;
			}
			if (res.status === 429) message = 'Trop de tentatives. Patientez quelques minutes avant de réessayer.';
			else if (res.status === 401 || res.status === 400) message = 'Identifiant ou mot de passe incorrect.';
			else message = `Connexion impossible pour le moment (erreur ${res.status}).`;
		} catch {
			message = 'Le serveur ne répond pas. Vérifiez votre connexion internet.';
		} finally {
			pending = false;
		}
	}
</script>

<svelte:head>
	<title>Se connecter · Prediclean</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="login">
	<a class="brand" href="/">Prediclean</a>
	<form class="panel" method="POST" onsubmit={submit} aria-describedby={message ? 'login-error' : undefined}>
		<h1>Se connecter</h1>
		<p class="muted">Espace réservé au testeur du pilote. Il n'est pas possible de créer un compte ici.</p>
		<div class="field">
			<label for="email">Identifiant (adresse e-mail)</label>
			<input id="email" name="email" type="email" autocomplete="username" required bind:value={email} />
		</div>
		<div class="field">
			<label for="password">Mot de passe</label>
			<input id="password" name="password" type={showPassword ? 'text' : 'password'} autocomplete="current-password" required bind:value={password} />
			<label class="show"><input type="checkbox" bind:checked={showPassword} /> Afficher le mot de passe</label>
		</div>
		{#if form?.message && !message}<p class="notice danger" role="alert">{form.message}</p>{/if}
		{#if message}
			<p id="login-error" class="notice danger" role="alert">{message}</p>
		{/if}
		<button class="btn primary wide" type="submit" disabled={pending}>{pending ? 'Connexion…' : 'Se connecter'}</button>
		<p class="small muted forgot">Mot de passe oublié ? Demandez à la personne qui vous a ouvert l'accès de le réinitialiser.</p>
	</form>
</main>

<style>
	.login {
		min-height: 100dvh;
		display: grid;
		place-content: center;
		gap: 1.25rem;
		padding: 1.5rem 1rem;
	}
	.brand {
		font-weight: 800;
		font-size: var(--step-2);
		color: var(--eau-strong);
		text-decoration: none;
	}
	form {
		width: min(26rem, calc(100vw - 2rem));
		padding: 1.5rem;
	}
	.wide {
		width: 100%;
	}
	.show {
		font-weight: 400;
		font-size: var(--step--1);
		display: flex;
		gap: 0.4rem;
		align-items: center;
	}
	.forgot {
		margin-top: 1rem;
	}
</style>
