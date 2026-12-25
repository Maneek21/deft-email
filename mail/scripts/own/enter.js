      // The address this tab was opened with works once. It is traded for a pass, which this tab alone keeps, also when it is loaded again.
      const at = (id) => document.getElementById(id), [, which, ticket] = location.pathname.split('/');
      let pass = null;
      const store = (value) => { try { if (value) sessionStorage.setItem(which, value); return sessionStorage.getItem(which); } catch { return value; } };
      /** Asks our program. What it refuses comes as an error with `said`. */
      const ask = async (what, given = {}) => {
        const answer = await fetch(`/${which}/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Email-Page': pass ?? '' }, body: JSON.stringify(given) }), said = await answer.json();
        if (!answer.ok) throw Object.assign(new Error(said.wrong), { said: true });
        return said;
      };
      const words = (error) => (error.said ? error.message : 'The window of Email was closed. Start Email again.');
      const show = (id) => { for (const one of document.querySelectorAll('main > *')) one.hidden = one.id !== id; };
      const over = (error) => { at('why').textContent = words(error); show('over'); };
      const enter = async () => {
        pass = store(null);
        if (!ticket) return;
        try { pass = store((await ask('in', { ticket })).pass); history.replaceState(null, '', `/${which}`); } catch (error) { if (!pass) throw error; }
      };
